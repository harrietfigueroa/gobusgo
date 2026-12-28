defmodule Gobusgo.Gtfs.Client do
  @body_bytes_max 16 * 1024 * 1024
  @attempt_count_max 3
  @redirect_count_max 3
  @connect_timeout_ms 5_000
  @receive_timeout_ms 15_000
  @deadline_ms 120_000
  @retry_delay_ms_base 1_000
  @retry_delay_ms_cap 8_000
  @validator_bytes_max 1_024

  @moduledoc """
  The one place that asks for a static GTFS feed over HTTP. Read
  `lib/gobusgo/gtfs/AGENTS.md` before changing it.

  `fetch/2` makes one conditional `GET` of a feed of `Gobusgo.Gtfs.Feeds` and
  returns the archive, that it has not changed, or the failure, each as a
  value; it raises only for arguments that break its contract. A request
  sends no credentials and no cookie, and its `User-Agent` names the
  application alone.

  ## Bounds

  A fetch ends within #{@deadline_ms} ms, whatever it is waiting for. A
  connection has #{@connect_timeout_ms} ms and each wait for bytes
  #{@receive_timeout_ms} ms. The body of a 200 is read up to
  #{@body_bytes_max} bytes, the most one stored object holds, and the
  connection is closed at the first byte past them. No other body is read.

  ## Redirects

  At most #{@redirect_count_max} redirects are followed, each to an HTTPS
  address at one of the feed's `redirect_hosts`.

  ## Retries

  Each address is asked at most #{@attempt_count_max} times. A 408, 429, 500,
  502, 503, or 504 is tried again, and so is a connection that fails, is cut,
  or stays silent. The wait is drawn from a window that doubles from
  #{@retry_delay_ms_base} ms to #{@retry_delay_ms_cap} ms; a `Retry-After`
  header names it instead. A wait that would outlast the deadline is not
  begun, and the failure is returned at once.
  """

  alias Gobusgo.Assert
  alias Gobusgo.Gtfs.Feeds
  alias Gobusgo.Gtfs.ZipDirectory

  @user_agent "gobusgo"
  @redirect_statuses [301, 302, 303, 307, 308]

  # https://www.rfc-editor.org/rfc/rfc9110#section-15 — checked 2026-12-27
  # https://www.rfc-editor.org/rfc/rfc6585#section-4 (429) — checked 2026-12-27
  @retry_statuses [408, 429, 500, 502, 503, 504]
  @retry_transport_reasons [
    :closed,
    :econnrefused,
    :econnreset,
    :ehostunreach,
    :enetunreach,
    :etimedout,
    :nxdomain,
    :timeout
  ]

  # A validator goes back in a header and into a JSON file, so it is kept
  # only as printable ASCII.
  @validator_pattern ~r/\A[\x20-\x7E]+\z/

  @typedoc """
  What a server gave to tell one version of a file from another, as it wrote
  it: some quote an entity tag and some do not. `nil` is one it did not give.
  """
  @type validators :: %{etag: String.t() | nil, last_modified: String.t() | nil}

  @type fetched :: %{
          kind: :fetched,
          url: String.t(),
          body: binary(),
          etag: String.t() | nil,
          last_modified: String.t() | nil,
          fetched_at: DateTime.t()
        }
  @type not_modified :: %{kind: :not_modified, checked_at: DateTime.t()}

  @typedoc """
    * `{:http_status, status}` — any status but 200, 304, and a redirect.
    * `:unexpected_not_modified` — a 304 to a request without a validator.
    * `{:refused_redirect, reason}` — to an address that is absent or
      malformed (`:address`), is not HTTPS (`:scheme`), or is at a host the
      feed does not list (`:host`).
    * `:too_many_redirects` — one more than are followed.
    * `:body_too_large` — the body passed its bound.
    * `{:not_an_archive, reason}` — a 200 whose body is no zip archive that
      can be read, such as a page of HTML or an archive cut short.
    * `{:transport, reason}` — a network fault, a body cut short of its
      stated length included.
    * `{:protocol, reason}` — an answer that breaks HTTP.
    * `:deadline_exceeded` — the fetch outlasted its deadline.
  """
  @type failure ::
          {:http_status, pos_integer()}
          | :unexpected_not_modified
          | {:refused_redirect, :address | :scheme | :host}
          | :too_many_redirects
          | :body_too_large
          | {:not_an_archive, ZipDirectory.error()}
          | {:transport, term()}
          | {:protocol, term()}
          | :deadline_exceeded

  @doc "The most bytes the archive of a feed may hold."
  @spec body_bytes_max() :: pos_integer()
  def body_bytes_max, do: @body_bytes_max

  @doc "The most milliseconds a fetch takes, unless its options name another."
  @spec deadline_ms() :: pos_integer()
  def deadline_ms, do: @deadline_ms

  @doc """
  Asks for `feed`, on the condition that it has changed since the copy that
  `options[:validators]` came with.

  Options:

    * `:validators`: the `t:validators/0` of the copy held, sent back as they
      were given. Without them the feed is asked for unconditionally.
    * `:deadline_ms`: the bound on the whole fetch, #{@deadline_ms} by
      default.
    * `:retry_delay_ms_base`: the first retry's window,
      #{@retry_delay_ms_base} by default.
    * `:clock`: a zero-arity function returning the current UTC `DateTime`.
    * `:transport_options`: options of the TLS connection, such as the
      authorities it trusts.
    * `:plug`: a Req plug that answers in place of the network.
  """
  @spec fetch(Feeds.feed(), Keyword.t()) ::
          {:ok, fetched() | not_modified()} | {:error, failure()}
  def fetch(%{url: url, redirect_hosts: [_host | _hosts] = redirect_hosts}, options)
      when is_binary(url) and is_list(options) do
    options =
      Keyword.validate!(options,
        validators: %{etag: nil, last_modified: nil},
        deadline_ms: @deadline_ms,
        retry_delay_ms_base: @retry_delay_ms_base,
        clock: &DateTime.utc_now/0,
        transport_options: [],
        plug: nil
      )

    deadline_ms = Keyword.fetch!(options, :deadline_ms)
    clock = Keyword.fetch!(options, :clock)
    Assert.condition(is_integer(deadline_ms), "deadline_ms must be an integer")
    Assert.condition(deadline_ms > 0, "deadline_ms must be positive, got: #{deadline_ms}")
    Assert.condition(is_function(clock, 0), "clock must be a zero-arity function")
    Assert.condition(URI.parse(url).scheme == "https", "a feed's address must use HTTPS")

    context = %{
      url: url,
      redirect_hosts: redirect_hosts,
      conditions: conditions(Keyword.fetch!(options, :validators)),
      deadline_at_ms: now_ms() + deadline_ms,
      retry_delay_ms_base: Keyword.fetch!(options, :retry_delay_ms_base),
      clock: clock,
      transport_options: Keyword.fetch!(options, :transport_options),
      plug: Keyword.fetch!(options, :plug)
    }

    # The fetch runs in a task so that the deadline bounds every redirect,
    # attempt, and wait together.
    task = Task.async(fn -> follow(context) end)

    case Task.yield(task, deadline_ms) || Task.shutdown(task, :brutal_kill) do
      {:ok, outcome} ->
        outcome

      nil ->
        {:error, :deadline_exceeded}

      {:exit, reason} ->
        raise Assert.AssertionError, message: "fetch task exited: #{inspect(reason)}"
    end
  end

  # https://www.rfc-editor.org/rfc/rfc9110#section-13.1 — checked 2026-12-27
  defp conditions(%{etag: etag, last_modified: last_modified}) do
    for {name, value} <- [{"if-none-match", etag}, {"if-modified-since", last_modified}],
        value != nil,
        do: {name, value}
  end

  defp follow(context) do
    Enum.reduce_while(
      0..@redirect_count_max,
      {:redirected, context.url},
      fn _redirect_count, {:redirected, url} ->
        url
        |> get(context)
        |> outcome(url, context)
        |> case do
          {:redirected, _target} = redirected -> {:cont, redirected}
          ended -> {:halt, ended}
        end
      end
    )
    |> case do
      {:redirected, _target} -> {:error, :too_many_redirects}
      ended -> ended
    end
  end

  defp get(url, context) do
    options = [
      url: url,
      headers: [
        {"accept-encoding", "identity"},
        {"user-agent", @user_agent} | context.conditions
      ],
      decode_body: false,
      compressed: false,
      redirect: false,
      retry: &retry(&1, &2, context),
      max_retries: @attempt_count_max - 1,
      retry_log_level: false,
      receive_timeout: @receive_timeout_ms,
      connect_options: [
        timeout: @connect_timeout_ms,
        protocols: [:http1],
        transport_opts: context.transport_options
      ],
      # A host with no IPv4 route connects over IPv6. Mint tries IPv6 first
      # and connects over IPv4 when that attempt fails, each attempt with the
      # connect timeout of its own.
      # https://hexdocs.pm/mint/Mint.HTTP.html#connect/4 — checked 2026-12-27
      inet6: true,
      into: &collect/2
    ]

    Req.get(options ++ plug_option(context.plug))
  end

  defp plug_option(nil), do: []
  defp plug_option(plug), do: [plug: plug]

  defp collect({:data, data}, {request, %Req.Response{status: 200} = response}) do
    body = response.body <> data

    if byte_size(body) <= @body_bytes_max do
      {:cont, {request, %{response | body: body}}}
    else
      {:halt, {request, Req.Response.put_private(%{response | body: ""}, :body_too_large, true)}}
    end
  end

  defp collect({:data, _data}, {request, response}), do: {:halt, {request, response}}

  defp outcome({:ok, %Req.Response{private: %{body_too_large: true}}}, _url, _context) do
    {:error, :body_too_large}
  end

  defp outcome({:ok, %Req.Response{status: 200} = response}, _url, context) do
    with :ok <- check_archive(response.body) do
      {:ok,
       %{
         kind: :fetched,
         url: context.url,
         body: response.body,
         etag: validator(response, "etag"),
         last_modified: validator(response, "last-modified"),
         fetched_at: context.clock.()
       }}
    end
  end

  defp outcome({:ok, %Req.Response{status: 304}}, _url, context) do
    case context.conditions do
      [] -> {:error, :unexpected_not_modified}
      _sent -> {:ok, %{kind: :not_modified, checked_at: context.clock.()}}
    end
  end

  defp outcome({:ok, %Req.Response{status: status} = response}, url, context)
       when status in @redirect_statuses do
    redirect_target(response, url, context.redirect_hosts)
  end

  defp outcome({:ok, %Req.Response{status: status}}, _url, _context) do
    {:error, {:http_status, status}}
  end

  defp outcome({:error, %Req.TransportError{reason: reason}}, _url, _context) do
    {:error, {:transport, reason}}
  end

  defp outcome({:error, %Req.HTTPError{reason: reason}}, _url, _context) do
    {:error, {:protocol, reason}}
  end

  defp outcome({:error, exception}, _url, _context) do
    raise Assert.AssertionError,
      message: "unrecognized request failure #{inspect(exception.__struct__)}"
  end

  defp check_archive(body) do
    byte_count = byte_size(body)
    tail_bytes = min(byte_count, ZipDirectory.tail_bytes_max())
    tail = binary_part(body, byte_count - tail_bytes, tail_bytes)

    case ZipDirectory.locate(tail, byte_count) do
      {:ok, _location} -> :ok
      {:error, reason} -> {:error, {:not_an_archive, reason}}
    end
  end

  defp validator(response, name) do
    with [value | _repeated] <- Req.Response.get_header(response, name),
         true <- byte_size(value) <= @validator_bytes_max,
         true <- value =~ @validator_pattern do
      value
    else
      _none -> nil
    end
  end

  defp redirect_target(response, url, redirect_hosts) do
    with [location | _repeated] <- Req.Response.get_header(response, "location"),
         {:ok, location} <- URI.new(location) do
      target = URI.merge(url, location)

      cond do
        target.scheme != "https" ->
          {:error, {:refused_redirect, :scheme}}

        String.downcase(target.host || "") not in redirect_hosts ->
          {:error, {:refused_redirect, :host}}

        true ->
          {:redirected, URI.to_string(target)}
      end
    else
      _malformed -> {:error, {:refused_redirect, :address}}
    end
  end

  defp retry(request, response_or_exception, context) do
    if transient?(response_or_exception) do
      delay_ms = delay_ms(request, response_or_exception, context)

      if now_ms() + delay_ms < context.deadline_at_ms do
        {:delay, delay_ms}
      else
        false
      end
    else
      false
    end
  end

  defp transient?(%Req.Response{status: status}), do: status in @retry_statuses

  defp transient?(%Req.TransportError{reason: reason}), do: reason in @retry_transport_reasons
  defp transient?(%{__exception__: true}), do: false

  defp delay_ms(request, response_or_exception, context) do
    case retry_after_ms(response_or_exception) do
      nil -> jittered_delay_ms(request, context.retry_delay_ms_base)
      retry_after_ms -> retry_after_ms
    end
  end

  # Req raises for a Retry-After value that is malformed or repeated, which
  # names no time, as one in the past does.
  defp retry_after_ms(%Req.Response{} = response) do
    case Req.Response.get_retry_after(response) do
      retry_after_ms when is_integer(retry_after_ms) and retry_after_ms > 0 -> retry_after_ms
      _no_time -> nil
    end
  rescue
    _exception -> nil
  end

  defp retry_after_ms(_exception), do: nil

  # Full jitter over an exponential window, so that several instances spread
  # out.
  defp jittered_delay_ms(request, delay_ms_base) do
    retry_count = Req.Request.get_private(request, :req_retry_count, 0)
    window_ms = min(@retry_delay_ms_cap, delay_ms_base * Integer.pow(2, retry_count))
    :rand.uniform(max(window_ms, 1))
  end

  defp now_ms, do: System.monotonic_time(:millisecond)
end

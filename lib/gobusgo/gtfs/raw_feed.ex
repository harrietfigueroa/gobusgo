defmodule Gobusgo.Gtfs.RawFeed do
  @destination_prefix "raw/gtfs"
  @archive_extension ".zip"
  @sidecar_extension ".json"
  @request_extension ".asked"

  @moduledoc """
  The stored form of one fetched feed: an archive, and a sidecar that says
  where it came from. Everything here is pure.

  ## Destinations

      #{@destination_prefix}/dt=YYYY-MM-DD/<feed id>/<request id>#{@archive_extension}
      #{@destination_prefix}/dt=YYYY-MM-DD/<feed id>/<request id>#{@sidecar_extension}

  `dt` is the UTC date the copy was stored on: the date of the fetch, or a
  later one, since a feed that has not changed is stored again each day.
  The request identifier is the fetch's UUID version 7, the same in every
  copy of it, so the names of a day sort by fetch.

  ## Content

  The archive is the body as it was received. The sidecar is one JSON object
  with its keys sorted:

    * `feedId` and `requestId`, as in the destination.
    * `url`, the address the feed was asked for at.
    * `etag` and `lastModified`, as the server wrote them, or null.
    * `fetchedAt`, the time of the fetch in UTC extended ISO 8601 at second
      precision.
    * `byteCount` and `sha256`, the size and the lowercase hexadecimal
      SHA-256 of the archive.

  ## A whole copy

  A copy is whole when both of its files are stored and the archive has the
  size and the hash its sidecar states. `files/2` lists the sidecar last, so
  that one that is stored vouches for an archive stored before it.

  ## A request without a copy

      #{@destination_prefix}/dt=YYYY-MM-DD/<feed id>/<request id>#{@request_extension}

  A feed no copy is stored of has a note of each request for it, stored
  before the request is made: one JSON object with `askedAt`, the time in the
  form of `fetchedAt`, `feedId`, and `requestId`.
  """

  alias Gobusgo.Assert
  alias Gobusgo.CanonicalJson
  alias Gobusgo.Destination
  alias Gobusgo.Gtfs.Client
  alias Gobusgo.RequestId
  alias Gobusgo.Schema

  @utc_time_zone "Etc/UTC"
  @sha256_pattern ~r/\A[0-9a-f]{64}\z/

  @sidecar_schema {:map,
                   %{
                     "byteCount" => :integer,
                     "etag" => {:nullable, :string},
                     "feedId" => :string,
                     "fetchedAt" => :string,
                     "lastModified" => {:nullable, :string},
                     "requestId" => :string,
                     "sha256" => :string,
                     "url" => :string
                   }}

  @request_schema {:map, %{"askedAt" => :string, "feedId" => :string, "requestId" => :string}}

  @typedoc "What the destination of a copy's files names."
  @type named :: %{feed_id: String.t(), stored_on: Date.t(), request_id: RequestId.t()}

  @typedoc "A copy without its content."
  @type copy :: %{
          feed_id: String.t(),
          stored_on: Date.t(),
          request_id: RequestId.t(),
          url: String.t(),
          etag: String.t() | nil,
          last_modified: String.t() | nil,
          fetched_at: DateTime.t(),
          byte_count: non_neg_integer(),
          sha256: String.t()
        }

  @type file :: %{destination: String.t(), content: binary()}

  @typedoc "A request for a feed, made at the UTC time `asked_at`."
  @type request :: %{feed_id: String.t(), request_id: RequestId.t(), asked_at: DateTime.t()}

  @doc "The prefix every destination of this dataset starts with."
  @spec destination_prefix() :: String.t()
  def destination_prefix, do: @destination_prefix

  @doc "The prefix of every copy of the feed `feed_id` stored on the UTC `date`."
  @spec partition_prefix(String.t(), Date.t()) :: String.t()
  def partition_prefix(feed_id, %Date{} = date) when is_binary(feed_id) do
    "#{@destination_prefix}/dt=#{Date.to_iso8601(date)}/#{feed_id}/"
  end

  @doc """
  Returns the copy that stores `fetched`, a fetch of the feed `feed_id`, on
  the UTC date of the fetch.
  """
  @spec build(%{feed_id: String.t(), fetched: Client.fetched(), request_id: RequestId.t()}) ::
          copy()
  def build(%{feed_id: feed_id, fetched: fetched, request_id: request_id}) do
    %{body: body, fetched_at: %DateTime{} = fetched_at} = fetched
    Assert.condition(RequestId.valid?(request_id), "request identifier must be a UUID version 7")
    Assert.condition(fetched_at.time_zone == @utc_time_zone, "fetch time must be in UTC")

    copy = %{
      feed_id: feed_id,
      stored_on: DateTime.to_date(fetched_at),
      request_id: request_id,
      url: fetched.url,
      etag: fetched.etag,
      last_modified: fetched.last_modified,
      fetched_at: DateTime.truncate(fetched_at, :second),
      byte_count: byte_size(body),
      sha256: sha256(body)
    }

    for destination <- [archive_destination(copy), sidecar_destination(copy)] do
      Assert.condition(
        match?({:ok, _segments}, Destination.validate(destination)),
        "built an invalid destination"
      )

      Assert.condition(
        parse_destination(destination) != :error,
        "built an unreadable destination"
      )
    end

    copy
  end

  @doc "The destination of a copy's archive."
  @spec archive_destination(named() | copy()) :: String.t()
  def archive_destination(named), do: stem(named) <> @archive_extension

  @doc "The destination of a copy's sidecar."
  @spec sidecar_destination(named() | copy()) :: String.t()
  def sidecar_destination(named), do: stem(named) <> @sidecar_extension

  defp stem(%{feed_id: feed_id, stored_on: stored_on, request_id: request_id}) do
    partition_prefix(feed_id, stored_on) <> request_id
  end

  @doc "The two files of `copy`, whose archive is `content`, in the order they are written."
  @spec files(copy(), binary()) :: [file(), ...]
  def files(copy, content) when is_binary(content) do
    Assert.condition(check_content(copy, content) == :ok, "the content is not the copy's")

    [
      %{destination: archive_destination(copy), content: content},
      %{destination: sidecar_destination(copy), content: sidecar(copy)}
    ]
  end

  defp sidecar(copy) do
    CanonicalJson.encode(%{
      "byteCount" => copy.byte_count,
      "etag" => copy.etag,
      "feedId" => copy.feed_id,
      "fetchedAt" => DateTime.to_iso8601(copy.fetched_at, :extended),
      "lastModified" => copy.last_modified,
      "requestId" => copy.request_id,
      "sha256" => copy.sha256,
      "url" => copy.url
    })
  end

  @doc """
  The copies `destinations` name both files of, the newest fetch of a day
  first. An archive or a sidecar without the other names none, and neither
  does a destination that is no copy's.
  """
  @spec named_copies([String.t()]) :: [named()]
  def named_copies(destinations) when is_list(destinations) do
    files = for destination <- destinations, do: parse_destination(destination)
    archived = for {:archive, named} <- files, into: MapSet.new(), do: named
    paired = for {:sidecar, named} <- files, named in archived, do: named
    Enum.sort_by(paired, & &1.request_id, :desc)
  end

  @doc "The note of `request`, stored on the UTC date it is made."
  @spec request_file(request()) :: file()
  def request_file(%{feed_id: feed_id, request_id: request_id, asked_at: asked_at}) do
    Assert.condition(RequestId.valid?(request_id), "request identifier must be a UUID version 7")
    Assert.condition(asked_at.time_zone == @utc_time_zone, "request time must be in UTC")
    named = %{feed_id: feed_id, stored_on: DateTime.to_date(asked_at), request_id: request_id}

    content =
      CanonicalJson.encode(%{
        "askedAt" => asked_at |> DateTime.truncate(:second) |> DateTime.to_iso8601(:extended),
        "feedId" => feed_id,
        "requestId" => request_id
      })

    %{destination: request_destination(named), content: content}
  end

  @doc "The destination of the note of a request."
  @spec request_destination(named()) :: String.t()
  def request_destination(named), do: stem(named) <> @request_extension

  @doc "The requests `destinations` name the note of, the newest first."
  @spec named_requests([String.t()]) :: [named()]
  def named_requests(destinations) when is_list(destinations) do
    files = for destination <- destinations, do: parse_destination(destination)
    requests = for {:request, named} <- files, do: named
    Enum.sort_by(requests, & &1.request_id, :desc)
  end

  @doc """
  Returns the time of the request `named`, whose note is `note`, or
  `:invalid_request_note` for content that `request_file/1` does not write
  there.
  """
  @spec parse_request(named(), binary()) :: {:ok, DateTime.t()} | {:error, :invalid_request_note}
  def parse_request(%{feed_id: feed_id, request_id: request_id}, note) when is_binary(note) do
    with {:ok, decoded} <- JSON.decode(note),
         nil <- Schema.mismatch(decoded, @request_schema),
         %{"feedId" => ^feed_id, "requestId" => ^request_id} <- decoded,
         {:ok, asked_at, 0} <- DateTime.from_iso8601(decoded["askedAt"]) do
      {:ok, asked_at}
    else
      _broken_rule -> {:error, :invalid_request_note}
    end
  end

  defp parse_destination(destination) do
    with @destination_prefix <> "/dt=" <> rest <- destination,
         [date, feed_id, name] <- String.split(rest, "/"),
         {:ok, stored_on} <- Date.from_iso8601(date),
         {:ok, file} <- file(Path.extname(name)),
         request_id = Path.rootname(name),
         true <- RequestId.valid?(request_id) do
      {file, %{feed_id: feed_id, stored_on: stored_on, request_id: request_id}}
    else
      _other -> :error
    end
  end

  defp file(@archive_extension), do: {:ok, :archive}
  defp file(@sidecar_extension), do: {:ok, :sidecar}
  defp file(@request_extension), do: {:ok, :request}
  defp file(_extension), do: :error

  @doc """
  Returns the copy that `sidecar`, read from the sidecar of `named`,
  describes, or `:invalid_sidecar` for content that `files/2` does not write
  there.
  """
  @spec parse_sidecar(named(), binary()) :: {:ok, copy()} | {:error, :invalid_sidecar}
  def parse_sidecar(%{feed_id: feed_id, request_id: request_id} = named, sidecar)
      when is_binary(sidecar) do
    with {:ok, decoded} <- JSON.decode(sidecar),
         nil <- Schema.mismatch(decoded, @sidecar_schema),
         %{"feedId" => ^feed_id, "requestId" => ^request_id} <- decoded,
         {:ok, fetched_at, 0} <- DateTime.from_iso8601(decoded["fetchedAt"]),
         true <- decoded["sha256"] =~ @sha256_pattern do
      {:ok,
       Map.merge(named, %{
         url: decoded["url"],
         etag: decoded["etag"],
         last_modified: decoded["lastModified"],
         fetched_at: fetched_at,
         byte_count: decoded["byteCount"],
         sha256: decoded["sha256"]
       })}
    else
      _broken_rule -> {:error, :invalid_sidecar}
    end
  end

  @doc "Whether `content` has the size and the hash that `copy` states."
  @spec check_content(copy(), binary()) :: :ok | {:error, :content_mismatch}
  def check_content(%{byte_count: byte_count, sha256: sha256}, content) when is_binary(content) do
    if byte_size(content) == byte_count and sha256(content) == sha256 do
      :ok
    else
      {:error, :content_mismatch}
    end
  end

  defp sha256(content), do: :sha256 |> :crypto.hash(content) |> Base.encode16(case: :lower)
end

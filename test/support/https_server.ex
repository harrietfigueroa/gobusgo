defmodule Gobusgo.Test.HttpsServer do
  @moduledoc """
  An HTTPS server on this machine that answers with exactly the bytes a test
  writes, a broken or endless answer included.

  `start/1` starts one under the test's supervisor. Its handler is called
  with each request, `%{path: path, headers: headers}`, and with a function
  that sends bytes and returns `:ok` or `{:error, reason}`. The connection is
  closed when the handler returns. `url/2` is an address at the server, and
  `transport_options/1` are the client options that trust its certificate,
  which is made anew for each server.
  """

  import ExUnit.Callbacks, only: [start_supervised!: 1]

  @curve {:namedCurve, :secp256r1}
  @accept_timeout_ms 5_000

  @type t :: %{port: :inet.port_number(), cacerts: [binary()]}
  @type request :: %{path: String.t(), headers: %{String.t() => String.t()}}
  @type send :: (iodata() -> :ok | {:error, term()})

  @doc "Starts a server at `localhost` that answers with `handler`."
  @spec start((request(), send() -> term())) :: t()
  def start(handler) when is_function(handler, 2) do
    %{server_config: server, client_config: client} = certificates()

    {:ok, listener} =
      :ssl.listen(
        0,
        [:binary, active: false, packet: :http_bin, reuseaddr: true, ip: {127, 0, 0, 1}] ++ server
      )

    {:ok, {_address, port}} = :ssl.sockname(listener)

    {Task, fn -> accept(listener, handler) end}
    |> Supervisor.child_spec(id: make_ref())
    |> start_supervised!()

    %{port: port, cacerts: Keyword.fetch!(client, :cacerts)}
  end

  @doc "The address of `path` at the server."
  @spec url(t(), String.t()) :: String.t()
  def url(%{port: port}, path), do: "https://localhost:#{port}#{path}"

  @doc "The options of a TLS connection that trusts the server."
  @spec transport_options(t()) :: Keyword.t()
  def transport_options(%{cacerts: cacerts}), do: [cacerts: cacerts]

  defp certificates do
    # The extension 2.5.29.17 is the name the certificate is for.
    name = {:Extension, {2, 5, 29, 17}, false, [dNSName: ~c"localhost"]}
    signed = [key: @curve, digest: :sha256]
    chain = %{root: signed, intermediates: [], peer: [{:extensions, [name]} | signed]}
    :public_key.pkix_test_data(%{server_chain: chain, client_chain: chain})
  end

  # The test's supervisor ends the loop.
  defp accept(listener, handler) do
    {:ok, transport} = :ssl.transport_accept(listener)

    with {:ok, socket} <- :ssl.handshake(transport, @accept_timeout_ms) do
      with {:ok, {:http_request, _method, {:abs_path, path}, _version}} <- receive_line(socket) do
        handler.(%{path: path, headers: headers(socket, %{})}, &:ssl.send(socket, &1))
      end

      :ssl.close(socket)
    end

    accept(listener, handler)
  end

  defp headers(socket, headers) do
    case receive_line(socket) do
      {:ok, {:http_header, _index, name, _reserved, value}} ->
        headers(socket, Map.put(headers, name |> to_string() |> String.downcase(), value))

      {:ok, :http_eoh} ->
        headers
    end
  end

  defp receive_line(socket), do: :ssl.recv(socket, 0, @accept_timeout_ms)
end

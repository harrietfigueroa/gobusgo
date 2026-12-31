defmodule Gobusgo.S3.ClientLogTest do
  # Makes a request raise in each way that puts a value of it into what is
  # raised, in a process that ends with it, and looks for the key, the body,
  # and the credentials in everything the VM logs. It takes Logger's
  # translator away, which every test shares, so it runs apart from them.
  use ExUnit.Case, async: false

  alias Gobusgo.S3.Client
  alias Gobusgo.Test.LogEvents

  @moduletag capture_log: true

  @key "the-key-of-the-object"
  @body "the-body-of-the-object"
  @credentials %{
    access_key_id: "the-access-key-id",
    secret_access_key: "the-secret-access-key",
    token: "the-session-token"
  }
  @secrets [@key, @body | Map.values(@credentials)]

  @request %{
    method: :put,
    key: @key,
    query: [],
    headers: [],
    body: @body,
    bytes_max: 1_024,
    repeatable: false
  }

  def refuse(:no_key, :no_body, :no_credentials), do: :ok

  setup do
    LogEvents.attach_raw()
  end

  defp raises(:no_function_clause), do: apply(__MODULE__, :refuse, [@key, @body, @credentials])
  defp raises(:no_case_clause), do: case({@key, @body, @credentials}, do: (:none -> :ok))
  defp raises(:its_message), do: raise("refused #{@key} #{@body} #{inspect(@credentials)}")

  # The events of a process that made the request and ended with what it
  # raised.
  defp crash(options) do
    options =
      Keyword.merge(
        [
          endpoint: "https://bucket.s3.us-west-2.amazonaws.com",
          region: "us-west-2",
          credentials: fn -> {:ok, @credentials} end
        ],
        options
      )

    {:ok, caller} =
      Task.start(fn ->
        receive do
          :request -> Client.request(@request, options)
        end
      end)

    monitor = Process.monitor(caller)
    send(caller, :request)
    assert_receive {:DOWN, ^monitor, :process, ^caller, reason}, 5_000
    {reason, LogEvents.take()}
  end

  defp assert_clean(term) do
    text = inspect(term, limit: :infinity, printable_limit: :infinity, structs: false)
    for secret <- @secrets, do: refute(text =~ secret, "#{secret} is in #{text}")
  end

  for {way, name} <- [
        no_function_clause: "FunctionClauseError",
        no_case_clause: "CaseClauseError",
        its_message: "RuntimeError"
      ] do
    test "a request that raises a #{name} over its values leaves none in a log" do
      {reason, events} = crash(plug: fn _conn -> raises(unquote(way)) end)

      assert_clean(events)
      assert_clean(reason)
      assert {%{message: message}, stacktrace} = reason
      assert message =~ unquote(name)
      assert Exception.format_stacktrace(stacktrace) =~ "client_log_test.exs"
      assert Enum.any?(events, &match?(%{msg: {:report, %{label: {Task.Supervisor, _}}}}, &1))
    end
  end

  test "credentials of another shape are in no log" do
    {reason, events} = crash(credentials: fn -> {:ok, Map.delete(@credentials, :token)} end)

    assert_clean(events)
    assert_clean(reason)
    assert {%{message: message}, _stacktrace} = reason
    assert message =~ "KeyError"
  end
end

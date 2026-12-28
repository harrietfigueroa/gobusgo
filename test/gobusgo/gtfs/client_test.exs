defmodule Gobusgo.Gtfs.ClientTest do
  # Drives fetch/2 against an HTTPS server on this machine that answers each
  # path as the case scripts it, broken answers included, and reports every
  # request to the test. The archives are built here; no agency is asked.
  use ExUnit.Case, async: true

  alias Gobusgo.Assert.AssertionError
  alias Gobusgo.Gtfs.Client
  alias Gobusgo.Reader
  alias Gobusgo.Test.HttpsServer
  alias Gobusgo.Test.ZipFixture
  alias Gobusgo.Writer

  @now ~U[2026-12-27 09:30:00.250000Z]
  @chunk_bytes 64 * 1024
  @archive ZipFixture.archive([{"agency.txt", "agency_name\nExample\n"}])
  @validators %{etag: "0x8DF6244A3B3C398", last_modified: "Fri, 25 Dec 2026 05:05:05 GMT"}

  # Each path answers with its responses in turn and repeats the last. A
  # response is the bytes to send or a function that sends them.
  defp serve(responses) do
    test_pid = self()
    {:ok, asked} = Agent.start_link(fn -> %{} end)

    HttpsServer.start(fn request, send ->
      send(test_pid, {:requested, request.path, request.headers})

      index =
        Agent.get_and_update(asked, fn counts ->
          {Map.get(counts, request.path, 0), Map.update(counts, request.path, 1, &(&1 + 1))}
        end)

      answers = Map.fetch!(responses, request.path)

      case Enum.at(answers, index, List.last(answers)) do
        answer when is_function(answer, 1) -> answer.(send)
        answer -> send.(answer)
      end
    end)
  end

  defp response(status, headers, body) do
    lines = for {name, value} <- headers, do: [name, ": ", value, "\r\n"]

    [
      "HTTP/1.1 #{status} Status\r\nconnection: close\r\n",
      "content-length: #{byte_size(body)}\r\n",
      lines,
      "\r\n",
      body
    ]
  end

  defp fetch(server, options \\ []) do
    feed = %{
      id: "example",
      url: HttpsServer.url(server, "/feed.zip"),
      redirect_hosts: ["localhost"],
      format: :schedule_zip
    }

    defaults = [
      clock: fn -> @now end,
      deadline_ms: 10_000,
      retry_delay_ms_base: 1,
      transport_options: HttpsServer.transport_options(server)
    ]

    Client.fetch(feed, Keyword.merge(defaults, options))
  end

  defp request_count(path) do
    receive do
      {:requested, ^path, _headers} -> 1 + request_count(path)
    after
      0 -> 0
    end
  end

  describe "a feed that is given" do
    test "comes with its archive, validators, address, and time" do
      headers = [{"ETag", @validators.etag}, {"Last-Modified", @validators.last_modified}]
      server = serve(%{"/feed.zip" => [response(200, headers, @archive)]})

      assert fetch(server) ==
               {:ok,
                %{
                  kind: :fetched,
                  url: HttpsServer.url(server, "/feed.zip"),
                  body: @archive,
                  etag: "0x8DF6244A3B3C398",
                  last_modified: "Fri, 25 Dec 2026 05:05:05 GMT",
                  fetched_at: @now
                }}
    end

    test "has no validators where the server gives none" do
      server = serve(%{"/feed.zip" => [response(200, [], @archive)]})
      assert {:ok, %{etag: nil, last_modified: nil}} = fetch(server)
    end

    test "drops a validator that no header or JSON file could hold" do
      server = serve(%{"/feed.zip" => [response(200, [{"ETag", <<?", 0xFF, ?">>}], @archive)]})
      assert {:ok, %{kind: :fetched, etag: nil}} = fetch(server)
    end

    test "is asked for unconditionally, under the application's name alone" do
      server = serve(%{"/feed.zip" => [response(200, [], @archive)]})
      {:ok, _fetched} = fetch(server)

      assert_received {:requested, "/feed.zip", headers}
      assert headers["user-agent"] == "gobusgo"

      for name <- ["if-none-match", "if-modified-since", "authorization", "cookie", "from"] do
        refute is_map_key(headers, name)
      end
    end
  end

  describe "a feed that is held" do
    test "sends its validators back as they were given" do
      server = serve(%{"/feed.zip" => [response(304, [], "")]})

      assert fetch(server, validators: @validators) ==
               {:ok, %{kind: :not_modified, checked_at: @now}}

      assert_received {:requested, "/feed.zip", headers}
      assert headers["if-none-match"] == "0x8DF6244A3B3C398"
      assert headers["if-modified-since"] == "Fri, 25 Dec 2026 05:05:05 GMT"
    end

    test "is fetched again once it has changed" do
      server = serve(%{"/feed.zip" => [response(200, [], @archive)]})
      assert {:ok, %{kind: :fetched, body: @archive}} = fetch(server, validators: @validators)
    end
  end

  test "a 304 with nothing held is a failure" do
    server = serve(%{"/feed.zip" => [response(304, [], "")]})
    assert fetch(server) == {:error, :unexpected_not_modified}
  end

  describe "a status that is no feed" do
    for status <- [204, 206, 300, 401, 403, 404, 410, 501] do
      test "#{status} is named and not tried again" do
        server = serve(%{"/feed.zip" => [response(unquote(status), [], "")]})

        assert fetch(server) == {:error, {:http_status, unquote(status)}}
        assert request_count("/feed.zip") == 1
      end
    end

    test "is named without its body being read" do
      endless = fn send ->
        send.("HTTP/1.1 404 Not Found\r\n\r\n")
        send_until_closed(send, 0)
      end

      server = serve(%{"/feed.zip" => [endless]})
      assert fetch(server) == {:error, {:http_status, 404}}
    end
  end

  describe "a transient failure" do
    for status <- [408, 429, 500, 502, 503, 504] do
      test "#{status} is tried again" do
        answers = [response(unquote(status), [], ""), response(200, [], @archive)]
        server = serve(%{"/feed.zip" => answers})

        assert {:ok, %{kind: :fetched}} = fetch(server)
        assert request_count("/feed.zip") == 2
      end
    end

    test "is named after the last attempt" do
      server = serve(%{"/feed.zip" => [response(503, [], "")]})

      assert fetch(server) == {:error, {:http_status, 503}}
      assert request_count("/feed.zip") == 3
    end

    test "a connection closed without an answer is tried again" do
      server = serve(%{"/feed.zip" => ["", response(200, [], @archive)]})
      assert {:ok, %{kind: :fetched}} = fetch(server)
    end

    test "is tried again no sooner than Retry-After names" do
      answers = [response(429, [{"Retry-After", "1"}], ""), response(200, [], @archive)]
      server = serve(%{"/feed.zip" => answers})
      {elapsed_us, result} = :timer.tc(fn -> fetch(server) end)

      assert {:ok, %{kind: :fetched}} = result
      assert elapsed_us >= 1_000_000
    end

    test "is returned at once where Retry-After passes the deadline" do
      server = serve(%{"/feed.zip" => [response(503, [{"Retry-After", "3600"}], "")]})

      assert fetch(server) == {:error, {:http_status, 503}}
      assert request_count("/feed.zip") == 1
    end

    test "is tried again where Retry-After names no time" do
      answers = [response(503, [{"Retry-After", "soon"}], ""), response(200, [], @archive)]
      server = serve(%{"/feed.zip" => answers})
      assert {:ok, %{kind: :fetched}} = fetch(server)
    end
  end

  test "a server that stays silent ends at the deadline" do
    server = serve(%{"/feed.zip" => [fn _send -> Process.sleep(2_000) end]})
    assert fetch(server, deadline_ms: 200) == {:error, :deadline_exceeded}
  end

  test "an answer that is no HTTP is a failure" do
    server = serve(%{"/feed.zip" => ["nonsense\r\n\r\n"]})
    assert {:error, {:protocol, _reason}} = fetch(server)
  end

  describe "a redirect" do
    for status <- [301, 302, 303, 307, 308] do
      test "#{status} is followed at a listed host, with the conditions" do
        server =
          serve(%{
            "/feed.zip" => [response(unquote(status), [{"Location", "/moved.zip"}], "moved")],
            "/moved.zip" => [response(304, [], "")]
          })

        assert {:ok, %{kind: :not_modified}} = fetch(server, validators: @validators)
        assert_received {:requested, "/moved.zip", %{"if-none-match" => "0x8DF6244A3B3C398"}}
      end
    end

    test "leaves the address of the feed as it was asked for" do
      server =
        serve(%{
          "/feed.zip" => [response(307, [{"Location", "/moved.zip"}], "")],
          "/moved.zip" => [response(200, [], @archive)]
        })

      assert {:ok, %{url: url}} = fetch(server)
      assert url == HttpsServer.url(server, "/feed.zip")
    end

    for {location, reason} <- [
          {"https://elsewhere.example/feed.zip", :host},
          {"//elsewhere.example/feed.zip", :host},
          {"https://localhost.elsewhere.example/feed.zip", :host},
          {"https://localhost@elsewhere.example/feed.zip", :host},
          {"http://localhost/feed.zip", :scheme},
          {"file:///etc/passwd", :scheme},
          {"https://local host/", :address}
        ] do
      test "to #{location} is refused for its #{reason}" do
        server =
          serve(%{"/feed.zip" => [response(302, [{"Location", unquote(location)}], "")]})

        assert fetch(server) == {:error, {:refused_redirect, unquote(reason)}}
        assert request_count("/feed.zip") == 1
      end
    end

    test "without an address is refused" do
      server = serve(%{"/feed.zip" => [response(302, [], "")]})
      assert fetch(server) == {:error, {:refused_redirect, :address}}
    end

    test "is followed three times and no more" do
      server = serve(%{"/feed.zip" => [response(302, [{"Location", "/feed.zip"}], "")]})

      assert fetch(server) == {:error, :too_many_redirects}
      assert request_count("/feed.zip") == 4
    end
  end

  describe "a body" do
    test "is bounded by what the storage takes" do
      bounds = [
        Writer.LocalFile.content_bytes_max(),
        Writer.S3.content_bytes_max(),
        Reader.LocalFile.content_bytes_max(),
        Reader.S3.content_bytes_max()
      ]

      assert Enum.uniq(bounds) == [Client.body_bytes_max()]
    end

    test "past the bound is refused while it arrives" do
      test_pid = self()

      endless = fn send ->
        send.("HTTP/1.1 200 OK\r\nconnection: close\r\n\r\n")
        send(test_pid, {:sent, send_until_closed(send, 0)})
      end

      server = serve(%{"/feed.zip" => [endless]})

      assert fetch(server) == {:error, :body_too_large}
      assert_receive {:sent, sent_bytes}, 5_000
      assert sent_bytes < 2 * Client.body_bytes_max()
    end

    test "cut short of its stated length is tried again, then a failure" do
      cut = fn send ->
        send.("HTTP/1.1 200 OK\r\ncontent-length: #{byte_size(@archive)}\r\n\r\n")
        send.(binary_part(@archive, 0, 40))
      end

      server = serve(%{"/feed.zip" => [cut]})

      assert {:error, {:transport, :closed}} = fetch(server)
      assert request_count("/feed.zip") == 3
    end

    test "cut short without a stated length is no archive" do
      cut = [
        "HTTP/1.1 200 OK\r\nconnection: close\r\n\r\n",
        binary_part(@archive, 0, byte_size(@archive) - 1)
      ]

      server = serve(%{"/feed.zip" => [cut]})
      assert fetch(server) == {:error, {:not_an_archive, :not_an_archive}}
    end

    for {name, body} <- [
          {"a page of HTML", "<!DOCTYPE html><html><body>Not available</body></html>"},
          {"nothing", ""}
        ] do
      test "that is #{name} is no archive" do
        server = serve(%{"/feed.zip" => [response(200, [], unquote(body))]})
        assert fetch(server) == {:error, {:not_an_archive, :not_an_archive}}
      end
    end
  end

  test "raises for a feed whose address is not HTTPS" do
    feed = %{id: "example", url: "http://localhost/", redirect_hosts: ["localhost"]}
    assert_raise AssertionError, ~r/HTTPS/, fn -> Client.fetch(feed, []) end
  end

  # Sends chunks until the other side is gone, at most 64 MiB, and returns
  # the count of bytes sent.
  defp send_until_closed(_send, sent_bytes) when sent_bytes >= 64 * 1024 * 1024, do: sent_bytes

  defp send_until_closed(send, sent_bytes) do
    case send.(:binary.copy("x", @chunk_bytes)) do
      :ok -> send_until_closed(send, sent_bytes + @chunk_bytes)
      {:error, _reason} -> sent_bytes
    end
  end
end

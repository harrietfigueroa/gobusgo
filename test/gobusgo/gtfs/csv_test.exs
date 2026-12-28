defmodule Gobusgo.Gtfs.CsvTest do
  # Verifies the row reader on small files written out by hand, in the
  # shapes feeds have, and on what a file can hold against the format. Each
  # file is read whole and cut into single bytes, so no result depends on
  # where a chunk ends.
  use ExUnit.Case, async: true

  alias Gobusgo.Gtfs.Csv

  @line_bytes_max 64 * 1024

  defp read(content, columns) do
    [whole, bytes] =
      for chunks <- [[content], for(<<byte <- content>>, do: <<byte>>)] do
        table = %{
          name: "stops.txt",
          chunks: chunks,
          required_columns: columns[:required] || [],
          optional_columns: columns[:optional] || []
        }

        with {:ok, rows} <- Csv.reduce_rows(table, [], &{:ok, [&1 | &2]}) do
          {:ok, Enum.reverse(rows)}
        end
      end

    assert whole == bytes
    whole
  end

  defp refused(line, reason), do: {:error, %{file: "stops.txt", line: line, reason: reason}}

  describe "columns" do
    for {name, content} <- [
          {"in the order asked for", "stop_id,stop_name\n7,Oak St\n"},
          {"in another order", "stop_name,stop_id\nOak St,7\n"},
          {"among columns nobody asked for", "zone_id,stop_name,tts,stop_id\n1,Oak St,,7\n"}
        ] do
      test "are read by name #{name}" do
        assert read(unquote(content), required: ["stop_id", "stop_name"]) ==
                 {:ok, [%{"stop_id" => "7", "stop_name" => "Oak St"}]}
      end
    end

    test "that are optional and missing are nil in every row" do
      assert read("stop_id\n7\n8\n", required: ["stop_id"], optional: ["parent_station"]) ==
               {:ok,
                [
                  %{"stop_id" => "7", "parent_station" => nil},
                  %{"stop_id" => "8", "parent_station" => nil}
                ]}
    end

    test "that are required and missing are refused by name" do
      assert read("stop_id\n7\n", required: ["stop_lat", "stop_id", "stop_lon"]) ==
               refused(1, {:missing_columns, ["stop_lat", "stop_lon"]})
    end

    test "are told apart by case" do
      assert read("Stop_ID\n7\n", required: ["stop_id"]) ==
               refused(1, {:missing_columns, ["stop_id"]})
    end

    test "asked for and named twice are refused" do
      assert read("stop_id,stop_id\n7,8\n", required: ["stop_id"]) ==
               refused(1, {:repeated_columns, ["stop_id"]})
    end

    test "nobody asked for may be named twice" do
      assert read("stop_id,,\n7,,\n", required: ["stop_id"]) == {:ok, [%{"stop_id" => "7"}]}
    end
  end

  describe "text" do
    for {name, content} <- [
          {"with a byte-order mark", "﻿stop_id,stop_name\n7,Oak St\n"},
          {"with a byte-order mark before a quoted name", "﻿\"stop_id\",stop_name\n7,Oak St\n"},
          {"with CRLF line endings", "stop_id,stop_name\r\n7,Oak St\r\n"},
          {"with no last line ending", "stop_id,stop_name\n7,Oak St"},
          {"with a carriage return and no line feed at the end",
           "stop_id,stop_name\r\n7,Oak St\r"},
          {"with every field quoted", ~s("stop_id","stop_name"\r\n"7","Oak St"\r\n)},
          {"with blank lines", "stop_id,stop_name\n\r\n7,Oak St\n\n\n"}
        ] do
      test "is read #{name}" do
        assert read(unquote(content), required: ["stop_id", "stop_name"]) ==
                 {:ok, [%{"stop_id" => "7", "stop_name" => "Oak St"}]}
      end
    end

    for {name, field, value} <- [
          {"a quoted comma", ~s("Oak St, North"), "Oak St, North"},
          {"quoted quotation marks", ~s("The ""Oak"" stop"), ~s(The "Oak" stop)},
          {"letters outside ASCII", "Peña Blvd", "Peña Blvd"},
          {"spaces around it", " Oak St ", " Oak St "},
          {"nothing", "", nil},
          {"nothing in quotes", ~s(""), nil}
        ] do
      test "of a field that holds #{name} is #{inspect(value)}" do
        assert read("stop_id,stop_name,zone_id\n7,#{unquote(field)},1\n", required: ["stop_name"]) ==
                 {:ok, [%{"stop_name" => unquote(value)}]}
      end
    end

    test "of a file with a header alone has no rows" do
      assert read("stop_id\r\n", required: ["stop_id"]) == {:ok, []}
    end
  end

  describe "a refused file names the line of" do
    for {name, content, line, reason} <- [
          {"a row with a field too few", "stop_id,stop_name\n7,Oak\n8\n", 3,
           {:field_count, 1, 2}},
          {"a row with a field too many", "stop_id,stop_name\n7,Oak,St\n", 2,
           {:field_count, 3, 2}},
          {"a row after blank lines", "stop_id,stop_name\n\n\n7\n", 4, {:field_count, 1, 2}},
          {"a quoted field its line leaves open", "stop_id,stop_name\n7,\"Oak\nSt\"\n8,Elm\n", 2,
           :malformed_quotes},
          {"a quoted field the file leaves open", "stop_id,stop_name\n7,\"Oak", 2,
           :malformed_quotes},
          {"a quotation mark in a plain field", "stop_id,stop_name\n7,Oak \"St\"\n", 2,
           :malformed_quotes},
          {"text after a closing quotation mark", "stop_id,stop_name\n7,\"Oak\" St\n", 2,
           :malformed_quotes},
          {"bytes that are not UTF-8", "stop_id,stop_name\n7,Pe\xF1a\n", 2, :invalid_utf8}
        ] do
      test name do
        assert read(unquote(content), required: ["stop_id", "stop_name"]) ==
                 refused(unquote(line), unquote(Macro.escape(reason)))
      end
    end

    for {name, content} <- [
          {"no bytes", ""},
          {"blank lines alone", "\n\r\n"},
          {"a byte-order mark alone", "﻿"}
        ] do
      test "its header, when it holds #{name}" do
        assert read(unquote(content), required: ["stop_id"]) == refused(1, :empty_file)
      end
    end
  end

  describe "a line" do
    defp read_long(line_bytes, line_ending) do
      chunk_bytes = 1_000
      content = "stop_id\n" <> String.duplicate("7", line_bytes) <> line_ending

      chunks =
        content
        |> Stream.unfold(fn
          "" -> nil
          rest -> String.split_at(rest, chunk_bytes)
        end)

      table = %{
        name: "stops.txt",
        chunks: chunks,
        required_columns: ["stop_id"],
        optional_columns: []
      }

      Csv.reduce_rows(table, 0, fn %{"stop_id" => id}, _bytes -> {:ok, byte_size(id)} end)
    end

    test "at the limit is read" do
      assert read_long(@line_bytes_max, "\n") == {:ok, @line_bytes_max}
    end

    for {name, line_ending} <- [{"ends", "\n"}, {"never ends", ""}] do
      test "over the limit is refused where it #{name}" do
        assert read_long(@line_bytes_max + 1, unquote(line_ending)) == refused(2, :line_too_long)
      end
    end

    test "that never ends is refused before the rest of the file is read" do
      endless = Stream.concat(["stop_id\n"], Stream.repeatedly(fn -> "7777777777777777" end))

      table = %{
        name: "stops.txt",
        chunks: endless,
        required_columns: ["stop_id"],
        optional_columns: []
      }

      assert Csv.reduce_rows(table, 0, fn _row, count -> {:ok, count + 1} end) ==
               refused(2, :line_too_long)
    end
  end

  test "a row the reducer refuses ends the read with its line" do
    table = %{
      name: "stops.txt",
      chunks: ["stop_id\n1\n2\n3\n"],
      required_columns: ["stop_id"],
      optional_columns: []
    }

    reducer = fn
      %{"stop_id" => "2"}, _ids -> {:error, :unwanted_stop}
      %{"stop_id" => id}, ids -> {:ok, [id | ids]}
    end

    assert Csv.reduce_rows(table, [], reducer) == refused(3, :unwanted_stop)
  end

  test "a kept value holds none of the file in memory" do
    # A binary longer than 64 bytes is held by reference, so a slice of the
    # chunk would report the chunk's size here.
    id = String.duplicate("7", 100)

    table = %{
      name: "stops.txt",
      chunks: ["stop_id,stop_name\n#{id},#{String.duplicate("a", 10_000)}\n"],
      required_columns: ["stop_id"],
      optional_columns: []
    }

    {:ok, kept} = Csv.reduce_rows(table, nil, fn %{"stop_id" => id}, _kept -> {:ok, id} end)

    assert kept == id
    assert :binary.referenced_byte_size(kept) == byte_size(id)
  end
end

defmodule Gobusgo.HighScores.EntryTest do
  # Checks the file of an entry: its bytes, that it reads back as the entry,
  # and that no bytes and no name in storage raise or read back as an entry a
  # list could not hold.
  use ExUnit.Case, async: true

  alias Gobusgo.Assert.AssertionError
  alias Gobusgo.HighScores.Entry
  alias Gobusgo.HighScores.Initials
  alias Gobusgo.HighScores.Lists

  @id "0123456789abcdef0123456789abcdef"
  @entry %{id: @id, initials: "ADA", score: 40, date: ~D[2026-12-30], number: 7}
  @destination "high-scores/train-snake/#{@id}.json"
  @content ~s({"date":"2026-12-30","initials":"ADA","number":7,"schemaVersion":1,"score":40})

  @mutation_seeds 1..20
  @mutation_count 200

  defp parse(content, destination \\ @destination) do
    Entry.parse("train-snake", %{destination: destination, content: content})
  end

  defp content(changes) do
    %{
      "schemaVersion" => 1,
      "initials" => "ADA",
      "score" => 40,
      "date" => "2026-12-30",
      "number" => 7
    }
    |> Map.merge(changes)
    |> JSON.encode!()
  end

  describe "file/2" do
    test "is canonical JSON under the list and the entry's id" do
      assert Entry.file("train-snake", @entry) == %{destination: @destination, content: @content}
    end

    test "holds a date and no time of day" do
      %{content: content} = Entry.file("train-snake", @entry)

      assert content |> JSON.decode!() |> Map.keys() |> Enum.sort() ==
               ["date", "initials", "number", "schemaVersion", "score"]

      assert JSON.decode!(content)["date"] == "2026-12-30"
    end

    for name <- Lists.names() do
      test "reads back as the entry in #{name}" do
        list = Lists.list(unquote(name))

        for score <- [list.score_min, list.score_max], number <- [1, Entry.number_max()] do
          entry = %{@entry | score: score, number: number}
          file = Entry.file(unquote(name), entry)

          assert Entry.parse(unquote(name), file) == {:ok, entry}
          assert byte_size(file.content) <= Entry.file_bytes_max()
        end
      end
    end

    for {name, change} <- [
          {"a malformed id", %{id: "SECRET"}},
          {"blocked initials", %{initials: "KKK"}},
          {"an impossible score", %{score: 286}},
          {"a number of 0", %{number: 0}},
          {"a year of five digits", %{date: Date.new!(10_000, 1, 1)}}
        ] do
      test "refuses #{name} and names neither initials nor id" do
        entry = Map.merge(@entry, unquote(Macro.escape(change)))
        error = assert_raise AssertionError, fn -> Entry.file("train-snake", entry) end

        for value <- [entry.id, entry.initials], do: refute(error.message =~ value)
      end
    end
  end

  describe "id?/1" do
    test "takes 32 lowercase hexadecimal digits" do
      assert Entry.id?(@id)
    end

    for value <- [
          "",
          "0123456789abcdef0123456789abcde",
          "0123456789abcdef0123456789abcdef0",
          "0123456789ABCDEF0123456789ABCDEF",
          "0123456789abcdef0123456789abcdef\n",
          "0123456789abcdef0123456789abcdeg",
          "../../../../../../../../../../ab",
          nil,
          1,
          ["a"]
        ] do
      test "refuses #{inspect(value)}" do
        refute Entry.id?(unquote(value))
      end
    end
  end

  describe "parse/2" do
    test "reads the entry, its id from the destination" do
      assert parse(@content) == {:ok, @entry}
    end

    test "passes over a field it does not know" do
      assert parse(content(%{"extra" => 1})) == {:ok, @entry}
    end

    for {name, changes} <- [
          {"another version", %{"schemaVersion" => 2}},
          {"a version that is no integer", %{"schemaVersion" => 1.0}},
          {"initials of four letters", %{"initials" => "ADAM"}},
          {"blocked initials", %{"initials" => "KKK"}},
          {"no initials", %{"initials" => nil}},
          {"a score of 0", %{"score" => 0}},
          {"a score past the highest", %{"score" => 286}},
          {"a score that is no integer", %{"score" => 40.0}},
          {"a score that is text", %{"score" => "40"}},
          {"a date that is no day", %{"date" => "2026-02-30"}},
          {"a time of day", %{"date" => "2026-12-30T08:00:00Z"}},
          {"a signed date", %{"date" => "+2026-12-30"}},
          {"a date that is no text", %{"date" => 20_261_230}},
          {"a number of 0", %{"number" => 0}},
          {"a number past the highest", %{"number" => 9_007_199_254_740_992}},
          {"a number that is no integer", %{"number" => 7.0}}
        ] do
      test "refuses #{name}" do
        assert parse(content(unquote(Macro.escape(changes)))) == :invalid
      end
    end

    for field <- ["date", "initials", "number", "schemaVersion", "score"] do
      test "refuses a file with no #{field}" do
        content =
          %{} |> content() |> JSON.decode!() |> Map.delete(unquote(field)) |> JSON.encode!()

        assert parse(content) == :invalid
      end
    end

    for content <- ["", " ", "null", "[]", "1e999", "{", "{}", <<255, 0, 1>>, "\"ADA\""] do
      test "refuses the bytes #{inspect(content)}" do
        assert parse(unquote(content)) == :invalid
      end
    end

    test "takes a file of the most bytes and refuses one more" do
      padding = String.duplicate(" ", Entry.file_bytes_max() - byte_size(@content))

      assert parse(@content <> padding) == {:ok, @entry}
      assert parse(@content <> padding <> " ") == :invalid
    end

    for destination <- [
          "high-scores/train-snake/#{@id}",
          "high-scores/train-snake/#{@id}.json.gz",
          "high-scores/train-snake/#{String.upcase(@id)}.json",
          "high-scores/train-snake/notes.json",
          "high-scores/train-snake/old/#{@id}.json",
          "high-scores/blackjack/#{@id}.json",
          "#{@id}.json"
        ] do
      test "refuses the destination #{destination}" do
        assert parse(@content, unquote(destination)) == :invalid
      end
    end

    # Changes, drops, and adds bytes of a good file at random. Each result is
    # an entry the list could hold or a refusal, and nothing raises.
    test "never raises on changed bytes, nor reads an entry past a bound" do
      for seed <- @mutation_seeds do
        :rand.seed(:exsss, {seed, seed, seed})

        for _mutation <- 1..@mutation_count do
          @content
          |> mutate(:rand.uniform(4))
          |> parse()
          |> case do
            {:ok, entry} ->
              assert entry.id == @id
              assert Initials.acceptable?(entry.initials)
              assert Lists.possible?("train-snake", entry.score)
              assert entry.number in 1..Entry.number_max()
              assert %Date{} = entry.date

            :invalid ->
              :ok
          end
        end
      end
    end
  end

  defp mutate(content, 0), do: content

  defp mutate(content, count) do
    index = :rand.uniform(max(byte_size(content), 1)) - 1
    <<head::binary-size(^index), _byte, tail::binary>> = content <> " "
    byte = Enum.random([:rand.uniform(256) - 1, Enum.random(~c"0123456789\"{},:.-eABC")])

    changed =
      case :rand.uniform(3) do
        1 -> <<head::binary, byte, tail::binary>>
        2 -> head <> tail
        3 -> <<head::binary, byte, byte, tail::binary>>
      end

    mutate(changed, count - 1)
  end
end

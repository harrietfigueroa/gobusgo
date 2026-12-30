defmodule Gobusgo.HighScores.Entry do
  @prefix "high-scores"
  @schema_version 1
  @file_bytes_max 256
  # The highest integer every reader of JSON holds exactly.
  @number_max 9_007_199_254_740_991

  @moduledoc """
  One score of a list and the file it is stored as,
  `#{@prefix}/<list>/<entry id>.json`. Everything here is pure.

  An entry holds the initials, the score, the date it was accepted, its
  number, and its id. The number orders equal scores: the lower one was
  accepted earlier. The id is 128 random bits as 32 lowercase hexadecimal
  digits, stands in the file's name alone, and names no player. An entry
  holds no time of day.

  A file is canonical JSON of at most #{@file_bytes_max} bytes. The storage
  is not trusted: `parse/2` returns an entry its list could hold, or
  `:invalid`.
  """

  alias Gobusgo.Assert
  alias Gobusgo.CanonicalJson
  alias Gobusgo.HighScores.Initials
  alias Gobusgo.HighScores.Lists
  alias Gobusgo.Schema

  @type id :: String.t()

  @type t :: %{
          id: id(),
          initials: String.t(),
          score: pos_integer(),
          date: Date.t(),
          number: pos_integer()
        }

  @type file :: %{destination: String.t(), content: binary()}

  @id_pattern ~r/\A[0-9a-f]{32}\z/
  @file_name_suffix ".json"
  @date_pattern ~r/\A\d{4}-\d{2}-\d{2}\z/

  @schema {:map,
           %{
             "date" => :string,
             "initials" => :string,
             "number" => :integer,
             "schemaVersion" => {:literal, @schema_version},
             "score" => :integer
           }}

  @doc "The highest number an entry has."
  @spec number_max() :: pos_integer()
  def number_max, do: @number_max

  @doc "Bytes one file holds at most."
  @spec file_bytes_max() :: pos_integer()
  def file_bytes_max, do: @file_bytes_max

  @doc "Whether `value`, which is any term, is an entry's id."
  @spec id?(term()) :: boolean()
  def id?(value) when is_binary(value), do: Regex.match?(@id_pattern, value)
  def id?(_value), do: false

  @doc "The prefix the destination of every file of the list `name` starts with."
  @spec prefix(Lists.name()) :: String.t()
  def prefix(name) do
    Assert.condition(Lists.name?(name), "the name must be a list's")
    "#{@prefix}/#{name}/"
  end

  @doc "The destination of the entry `id` in the list `name`."
  @spec destination(Lists.name(), id()) :: String.t()
  def destination(name, id) do
    Assert.condition(id?(id), "an entry id must be 32 lowercase hexadecimal digits")
    prefix(name) <> id <> @file_name_suffix
  end

  @doc "The file of `entry` in the list `name`."
  @spec file(Lists.name(), t()) :: file()
  def file(name, %{id: id, date: %Date{} = date} = entry) do
    content =
      CanonicalJson.encode(%{
        "date" => Date.to_iso8601(date),
        "initials" => entry.initials,
        "number" => entry.number,
        "schemaVersion" => @schema_version,
        "score" => entry.score
      })

    file = %{destination: destination(name, id), content: content}
    Assert.condition(parse(name, file) == {:ok, entry}, "a file must read back as its entry")
    file
  end

  @doc "The entry `file` holds, or `:invalid` for one the list `name` could not hold."
  @spec parse(Lists.name(), file()) :: {:ok, t()} | :invalid
  def parse(name, %{destination: destination, content: content})
      when is_binary(destination) and is_binary(content) do
    with {:ok, id} <- parse_id(name, destination),
         {:ok, decoded} <- decode(content),
         nil <- Schema.mismatch(decoded, @schema),
         %{"initials" => initials, "score" => score, "number" => number} = decoded,
         true <- Initials.acceptable?(initials),
         true <- Lists.possible?(name, score),
         true <- number in 1..@number_max,
         {:ok, date} <- parse_date(decoded["date"]) do
      {:ok, %{id: id, initials: initials, score: score, date: date, number: number}}
    else
      _broken_rule -> :invalid
    end
  end

  defp parse_id(name, destination) do
    id =
      destination |> String.replace_prefix(prefix(name), "") |> Path.basename(@file_name_suffix)

    if id?(id) and destination(name, id) == destination do
      {:ok, id}
    else
      :invalid
    end
  end

  # The size is checked first, so no larger content is decoded.
  defp decode(content) do
    if byte_size(content) <= @file_bytes_max do
      JSON.decode(content)
    else
      :invalid
    end
  end

  # `Date.from_iso8601/1` also takes a sign before the year.
  defp parse_date(text) do
    if Regex.match?(@date_pattern, text) do
      Date.from_iso8601(text)
    else
      :invalid
    end
  end
end

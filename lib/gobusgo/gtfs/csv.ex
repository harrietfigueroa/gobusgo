defmodule Gobusgo.Gtfs.Csv do
  @line_bytes_max 64 * 1024
  @whole_number_max 0xFFFFFFFF

  @moduledoc """
  Reads one GTFS text file row by row, from its content in chunks of any
  size, holding a chunk and a line at a time. Everything here is pure.

  The first line names the columns, in any order, and a caller asks for
  columns by name. A byte-order mark, either line ending, quoted fields, and
  blank lines are read as they stand. GTFS allows no line break within a
  value, so a row is one line and a quoted field that its line leaves open
  is malformed. A line holds at most #{@line_bytes_max} bytes.

  What a file can hold against these rules is returned as a value that names
  the file and the line.
  """

  alias Gobusgo.Assert
  alias NimbleCSV.RFC4180

  @byte_order_mark "﻿"

  @typedoc """
  A file to read: the `name` its errors give, its content in `chunks`, the
  columns it must have, and those it may leave out.
  """
  @type table :: %{
          name: String.t(),
          chunks: Enumerable.t(),
          required_columns: [String.t()],
          optional_columns: [String.t()]
        }

  @typedoc """
  The value of every column asked for, by name: `nil` where the field is
  empty and where the file has no such column.
  """
  @type row :: %{String.t() => String.t() | nil}

  @typedoc """
    * `:empty_file` — no line names the columns.
    * `{:missing_columns, names}` — the required columns the file lacks.
    * `{:repeated_columns, names}` — columns asked for that it names twice.
    * `:line_too_long` — the line is over the limit.
    * `:invalid_utf8` — the line is not UTF-8.
    * `:malformed_quotes` — a quotation mark stands where none may.
    * `{:field_count, count, expected}` — the row has not one field for each
      column the first line names.
    * Any other term is one the reducer returned.
  """
  @type reason :: term()

  @type error :: %{file: String.t(), line: pos_integer(), reason: reason()}

  @doc """
  Calls `reducer` with each row and the accumulator, in the file's order, and
  returns the last accumulator. The reducer returns `{:ok, accumulator}`, or
  `{:error, reason}` to refuse the row, which ends the read with the row's
  line beside the reason. The strings of a row are copies, so one that is
  kept keeps nothing else of the file in memory.
  """
  @spec reduce_rows(table(), accumulator, (row(), accumulator ->
                                             {:ok, accumulator} | {:error, term()})) ::
          {:ok, accumulator} | {:error, error()}
        when accumulator: term()
  def reduce_rows(%{chunks: chunks} = table, accumulator, reducer) when is_function(reducer, 2) do
    state = %{carry: "", line: 0, header: nil, accumulator: accumulator}
    context = %{table: table, reducer: reducer}

    result =
      Enum.reduce_while(chunks, {:ok, state}, fn chunk, {:ok, state} ->
        case put_chunk(chunk, state, context) do
          {:ok, state} -> {:cont, {:ok, state}}
          {:error, line, reason} -> {:halt, {:error, line, reason}}
        end
      end)

    with {:ok, state} <- result,
         {:ok, %{header: %{}, accumulator: accumulator}} <- finish(state, context) do
      {:ok, accumulator}
    else
      {:ok, %{header: nil}} -> {:error, %{file: table.name, line: 1, reason: :empty_file}}
      {:error, line, reason} -> {:error, %{file: table.name, line: line, reason: reason}}
    end
  end

  @doc """
  Refuses a row for a `reason` that rests on several rows together, whose
  line a second read of the file finds: the row `at_fault?` holds for, at
  the `occurrence` given, counted from 1. The file has to hold it.
  """
  @spec refuse_row(table(), %{
          reason: term(),
          occurrence: pos_integer(),
          at_fault?: (row() -> boolean())
        }) :: {:error, error()}
  def refuse_row(table, %{reason: reason, occurrence: occurrence, at_fault?: at_fault?}) do
    result =
      reduce_rows(table, occurrence, fn row, occurrence ->
        cond do
          not at_fault?.(row) -> {:ok, occurrence}
          occurrence > 1 -> {:ok, occurrence - 1}
          true -> {:error, reason}
        end
      end)

    Assert.condition(match?({:error, _error}, result), "#{table.name} changed while it was read")
    result
  end

  @doc "The value `row` has in `column`, a column that no row may leave empty."
  @spec required(row(), String.t()) ::
          {:ok, String.t()} | {:error, {:missing_value, String.t()}}
  def required(row, column) when is_map(row) and is_binary(column) do
    case Map.fetch!(row, column) do
      nil -> {:error, {:missing_value, column}}
      value -> {:ok, value}
    end
  end

  @doc """
  The text `row` has for riders in `column`, without the spaces around it:
  `nil` where the field is empty or holds nothing else.
  """
  @spec text(row(), String.t()) :: String.t() | nil
  def text(row, column) when is_map(row) and is_binary(column) do
    case Map.fetch!(row, column) do
      nil -> nil
      value -> trimmed(String.trim(value))
    end
  end

  defp trimmed(""), do: nil
  defp trimmed(text), do: text

  @doc "The text `text/2` gives, in a column where a row must have one."
  @spec required_text(row(), String.t()) ::
          {:ok, String.t()} | {:error, {:missing_value, String.t()}}
  def required_text(row, column) do
    case text(row, column) do
      nil -> {:error, {:missing_value, column}}
      text -> {:ok, text}
    end
  end

  @doc """
  The whole number `row` has in `column`, from 0 to #{@whole_number_max}, a
  column that no row may leave empty.
  """
  @spec whole_number(row(), String.t()) ::
          {:ok, non_neg_integer()}
          | {:error, {:missing_value, String.t()} | {:invalid_number, String.t()}}
  def whole_number(row, column) do
    with {:ok, text} <- required(row, column) do
      case Integer.parse(text) do
        {number, ""} when number in 0..@whole_number_max -> {:ok, number}
        _other -> {:error, {:invalid_number, column}}
      end
    end
  end

  defp put_chunk(chunk, state, context) do
    put_lines(:binary.split(state.carry <> chunk, "\n", [:global]), state, context)
  end

  # What follows the last line ending is the start of a line, which the next
  # chunk goes on with.
  defp put_lines([carry], state, _context) do
    if byte_size(carry) <= @line_bytes_max do
      {:ok, %{state | carry: carry}}
    else
      {:error, state.line + 1, :line_too_long}
    end
  end

  defp put_lines([line | lines], state, context) do
    with {:ok, state} <- put_line(line, state, context), do: put_lines(lines, state, context)
  end

  defp finish(%{carry: ""} = state, _context), do: {:ok, state}
  defp finish(%{carry: line} = state, context), do: put_line(line, state, context)

  defp put_line(line, state, context) do
    number = state.line + 1

    with {:ok, text} <- line_text(line, number),
         {:ok, state} <- put_text(text, state, context) do
      {:ok, %{state | line: number}}
    else
      {:error, reason} -> {:error, number, reason}
    end
  end

  defp line_text(line, number) do
    cond do
      byte_size(line) > @line_bytes_max -> {:error, :line_too_long}
      not String.valid?(line, :fast_ascii) -> {:error, :invalid_utf8}
      number == 1 -> {:ok, line |> trim_line_ending() |> trim_byte_order_mark()}
      true -> {:ok, trim_line_ending(line)}
    end
  end

  defp trim_byte_order_mark(@byte_order_mark <> text), do: text
  defp trim_byte_order_mark(text), do: text

  defp trim_line_ending(line) do
    text_bytes = byte_size(line) - 1

    case line do
      <<text::binary-size(^text_bytes), "\r">> -> text
      _other -> line
    end
  end

  defp put_text("", state, _context), do: {:ok, state}

  defp put_text(text, %{header: nil} = state, %{table: table}) do
    with {:ok, names} <- fields(text), {:ok, header} <- header(names, table) do
      {:ok, %{state | header: header}}
    end
  end

  defp put_text(text, %{header: header} = state, %{reducer: reducer}) do
    with {:ok, fields} <- fields(text),
         {:ok, row} <- row(List.to_tuple(fields), header),
         {:ok, accumulator} <- reducer.(row, state.accumulator) do
      {:ok, %{state | accumulator: accumulator}}
    end
  end

  defp fields(text) do
    [fields] = RFC4180.parse_enumerable([text], skip_headers: false)
    {:ok, fields}
  rescue
    NimbleCSV.ParseError -> {:error, :malformed_quotes}
  end

  defp header(names, %{required_columns: required, optional_columns: optional}) do
    requested = required ++ optional
    missing = required -- names
    repeated = Enum.filter(requested, fn name -> Enum.count(names, &(&1 == name)) > 1 end)

    cond do
      missing != [] ->
        {:error, {:missing_columns, missing}}

      repeated != [] ->
        {:error, {:repeated_columns, repeated}}

      true ->
        columns = for name <- requested, do: {name, Enum.find_index(names, &(&1 == name))}
        {:ok, %{field_count: length(names), columns: columns}}
    end
  end

  defp row(fields, %{field_count: field_count, columns: columns})
       when tuple_size(fields) == field_count do
    {:ok, Map.new(columns, fn {name, index} -> {name, value(fields, index)} end)}
  end

  defp row(fields, %{field_count: field_count}) do
    {:error, {:field_count, tuple_size(fields), field_count}}
  end

  defp value(_fields, nil), do: nil

  # A field is a slice of the chunk it was read from.
  defp value(fields, index) do
    case elem(fields, index) do
      "" -> nil
      field -> :binary.copy(field)
    end
  end
end

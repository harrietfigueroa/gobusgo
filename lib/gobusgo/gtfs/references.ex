defmodule Gobusgo.Gtfs.References do
  @moduledoc """
  Checks that what one file of a feed names stands in another. Everything
  here is pure.
  """

  alias Gobusgo.Assert
  alias Gobusgo.Gtfs.Csv

  @typedoc """
  The identifiers that the file `file` names in `column`, as they were read
  from `chunks`, the map that holds an entry for each one there is, and the
  reason a row is refused for that names another. The chunks can be
  enumerated again.
  """
  @type request :: %{
          file: String.t(),
          chunks: Enumerable.t(),
          column: String.t(),
          ids: Enumerable.t(),
          known: map(),
          reason: atom()
        }

  @doc """
  Returns `:ok` where `known` holds every one of `ids`, and otherwise
  refuses the first row that names one it lacks, which a second read of the
  file finds.
  """
  @spec check(request()) :: :ok | {:error, Csv.error()}
  def check(%{ids: ids, known: known} = request) when is_map(known) do
    if Enum.all?(ids, &is_map_key(known, &1)), do: :ok, else: refusal(request)
  end

  defp refusal(%{file: file, chunks: chunks, column: column, known: known, reason: reason}) do
    table = %{name: file, chunks: chunks, required_columns: [column], optional_columns: []}

    result =
      Csv.reduce_rows(table, nil, fn row, nil ->
        if is_map_key(known, row[column]), do: {:ok, nil}, else: {:error, reason}
      end)

    Assert.condition(match?({:error, _error}, result), "#{file} changed while it was read")
    result
  end
end

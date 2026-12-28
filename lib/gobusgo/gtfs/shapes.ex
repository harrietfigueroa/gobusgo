defmodule Gobusgo.Gtfs.Shapes do
  @moduledoc """
  The lines a feed's trips follow, from its shapes.txt, in the encoded
  polyline format. Everything here is pure.

  The rows of a shape need not stand together, nor in the order of its
  points: `shape_pt_sequence` gives that, and its values can skip. The pass
  holds a shape's rows as binaries of 20 bytes a row. A shape no trip names
  is left out, and nothing but an empty identifier is refused for one.
  https://gtfs.org/documentation/schedule/reference/#shapestxt — checked 2026-12-27
  """

  alias Gobusgo.Gtfs.Csv
  alias Gobusgo.Gtfs.Position
  alias Gobusgo.Gtfs.References
  alias Gobusgo.Polyline

  @shapes_file "shapes.txt"
  @trips_file "trips.txt"
  @position_columns %{lat: "shape_pt_lat", lon: "shape_pt_lon"}

  @typedoc """
  The line of each shape by its `shape_id`, `nil` for one that stays at one
  point, which is no line. A feed without shapes.txt has no shapes.
  """
  @type t :: %{String.t() => String.t() | nil}

  @typedoc """
  Why a row is refused, beside the reasons of `Gobusgo.Gtfs.Csv` and of
  `Gobusgo.Gtfs.Position`.

    * `{:missing_value, column}` — the row leaves a required field empty.
    * `{:invalid_number, column}` — no whole number from 0 to 4,294,967,295.
    * `:repeated_point_sequence` — an earlier row has the shape and the
      `shape_pt_sequence`.
    * `:unknown_shape` — the row of trips.txt names a shape the feed lacks.
  """
  @type reason ::
          {:missing_value, String.t()}
          | {:invalid_number, String.t()}
          | :repeated_point_sequence
          | :unknown_shape
          | Position.reason()

  @type error :: Csv.error()

  @typedoc """
  The content of the feed's files in chunks, by file name, and the shapes
  that its trips.txt names. The chunks can be enumerated more than once.
  """
  @type request :: %{
          chunks: %{String.t() => Enumerable.t()},
          shape_ids: MapSet.t(String.t())
        }

  @doc "Reads the shapes that a feed's trips name, and checks that the feed has each."
  @spec read(request()) :: {:ok, t()} | {:error, error()}
  def read(%{chunks: %{@shapes_file => shapes_chunks} = chunks, shape_ids: %MapSet{} = shape_ids}) do
    initial = %{shape_ids: shape_ids, rows: %{}, run: nil}

    with {:ok, state} <- Csv.reduce_rows(table(shapes_chunks), initial, &put_row/2),
         %{rows: rows} = end_run(state),
         :ok <- check_trips(rows, shape_ids, chunks) do
      lines(rows, shapes_chunks)
    end
  end

  def read(%{chunks: %{}}), do: {:ok, %{}}

  defp table(chunks) do
    %{
      name: @shapes_file,
      chunks: chunks,
      required_columns: ["shape_id", "shape_pt_lat", "shape_pt_lon", "shape_pt_sequence"],
      optional_columns: []
    }
  end

  defp put_row(row, %{shape_ids: shape_ids} = state) do
    with {:ok, shape_id} <- Csv.required(row, "shape_id") do
      if shape_id in shape_ids, do: put_point(row, state, shape_id), else: {:ok, state}
    end
  end

  defp put_point(row, state, shape_id) do
    with {:ok, %{lat: lat, lon: lon}} <- Position.read(row, @position_columns),
         {:ok, sequence} <- Csv.whole_number(row, "shape_pt_sequence") do
      %{run: run} = state = put_run(state, shape_id)
      entry = <<sequence::32, lat::float, lon::float>>
      {:ok, %{state | run: %{run | entries: [run.entries | entry]}}}
    end
  end

  # A run is the rows of one shape that stand together in the file. It is
  # added to the shape's rows once, when it ends.
  defp put_run(%{run: %{shape_id: shape_id}} = state, shape_id), do: state
  defp put_run(state, shape_id), do: %{end_run(state) | run: %{shape_id: shape_id, entries: []}}

  defp end_run(%{run: nil} = state), do: state

  defp end_run(%{run: %{shape_id: shape_id, entries: entries}, rows: rows} = state) do
    entries = IO.iodata_to_binary(entries)
    rows = Map.update(rows, shape_id, entries, fn earlier -> earlier <> entries end)
    %{state | rows: rows, run: nil}
  end

  defp check_trips(rows, shape_ids, %{@trips_file => chunks}) do
    References.check(%{
      file: @trips_file,
      chunks: chunks,
      column: "shape_id",
      ids: shape_ids,
      known: rows,
      reason: :unknown_shape
    })
  end

  # One shape is unpacked at a time.
  defp lines(rows, chunks) do
    Enum.reduce_while(Enum.sort(rows), {:ok, %{}}, fn {shape_id, entries}, {:ok, lines} ->
      points =
        for <<sequence::32, lat::float, lon::float <- entries>>, do: {sequence, [lon, lat]}

      points = Enum.sort(points)

      case repeated_sequence(points) do
        nil -> {:cont, {:ok, Map.put(lines, shape_id, line(points))}}
        sequence -> {:halt, repeated(chunks, shape_id, sequence)}
      end
    end)
  end

  defp repeated_sequence([{sequence, _point}, {sequence, _other} | _points]), do: sequence
  defp repeated_sequence([_point | points]), do: repeated_sequence(points)
  defp repeated_sequence([]), do: nil

  defp line(points) do
    points
    |> Enum.map(&elem(&1, 1))
    |> Enum.dedup()
    |> case do
      [_point] -> nil
      points -> Polyline.encode(points)
    end
  end

  defp repeated(chunks, shape_id, sequence) do
    Csv.refuse_row(table(chunks), %{
      reason: :repeated_point_sequence,
      occurrence: 2,
      at_fault?: fn row ->
        row["shape_id"] == shape_id and
          Csv.whole_number(row, "shape_pt_sequence") == {:ok, sequence}
      end
    })
  end
end

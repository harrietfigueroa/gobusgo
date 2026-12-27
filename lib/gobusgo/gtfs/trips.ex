defmodule Gobusgo.Gtfs.Trips do
  @moduledoc """
  The trips of a feed, from its trips.txt. Everything here is pure.

  Each trip runs once a service day, at the times stop_times.txt gives it. A
  feed whose frequencies.txt has a row repeats a trip at an interval instead,
  and is refused; one whose frequencies.txt has none is read.
  https://gtfs.org/documentation/schedule/reference/#tripstxt — checked 2026-12-27
  https://gtfs.org/documentation/schedule/reference/#frequenciestxt — checked 2026-12-27
  """

  alias Gobusgo.Gtfs.Csv

  @trips_file "trips.txt"
  @frequencies_file "frequencies.txt"

  @typedoc """
  A trip by the identifiers of the feed. `headsign` is without the spaces
  around it. It, `direction_id`, and `shape_id` are `nil` where the feed
  leaves them out.
  """
  @type trip :: %{
          id: String.t(),
          route_id: String.t(),
          service_id: String.t(),
          headsign: String.t() | nil,
          direction_id: 0 | 1 | nil,
          shape_id: String.t() | nil
        }

  @type t :: %{String.t() => trip()}

  @typedoc """
  Why a row is refused, beside the reasons of `Gobusgo.Gtfs.Csv`.

    * `{:missing_value, column}` — the row leaves a required field empty.
    * `:invalid_direction` — the direction is neither 0, 1, nor empty.
    * `:repeated_trip` — an earlier row has the trip's identifier.
    * `:unsupported_frequencies` — frequencies.txt has a row.
  """
  @type reason ::
          {:missing_value, String.t()}
          | :invalid_direction
          | :repeated_trip
          | :unsupported_frequencies

  @type error :: {:missing_file, String.t()} | Csv.error()

  @doc """
  Reads the trips of a feed, by their identifiers, from the content of its
  files in chunks, by file name. A file the feed lacks has no entry, and
  other files are ignored.
  """
  @spec read(%{String.t() => Enumerable.t()}) :: {:ok, t()} | {:error, error()}
  def read(%{@trips_file => trips_chunks} = chunks) do
    with :ok <- check_frequencies(chunks), do: read_trips(trips_chunks)
  end

  def read(%{}), do: {:error, {:missing_file, @trips_file}}

  defp check_frequencies(%{@frequencies_file => chunks}) do
    table = %{name: @frequencies_file, chunks: chunks, required_columns: [], optional_columns: []}

    case Csv.reduce_rows(table, nil, fn _row, nil -> {:error, :unsupported_frequencies} end) do
      {:ok, nil} -> :ok
      {:error, %{reason: :empty_file}} -> :ok
      {:error, _reason} = error -> error
    end
  end

  defp check_frequencies(%{}), do: :ok

  defp read_trips(chunks) do
    table = %{
      name: @trips_file,
      chunks: chunks,
      required_columns: ["trip_id", "route_id", "service_id"],
      optional_columns: ["trip_headsign", "direction_id", "shape_id"]
    }

    initial = %{trips: %{}, texts: %{}}

    with {:ok, %{trips: trips}} <- Csv.reduce_rows(table, initial, &put_trip/2), do: {:ok, trips}
  end

  defp put_trip(row, %{trips: trips, texts: texts}) do
    with {:ok, id} <- required(row, "trip_id"),
         {:ok, route_id} <- required(row, "route_id"),
         {:ok, service_id} <- required(row, "service_id"),
         {:ok, direction_id} <- direction_id(row["direction_id"]),
         :ok <- check_new(trips, id) do
      values = [route_id, service_id, headsign(row["trip_headsign"]), row["shape_id"]]

      {[route_id, service_id, headsign, shape_id], texts} =
        Enum.map_reduce(values, texts, &share/2)

      trip = %{
        id: id,
        route_id: route_id,
        service_id: service_id,
        headsign: headsign,
        direction_id: direction_id,
        shape_id: shape_id
      }

      {:ok, %{trips: Map.put(trips, id, trip), texts: texts}}
    end
  end

  # The trips of a feed repeat a few hundred texts, so every trip with one
  # refers to the same string in memory.
  defp share(text, texts) do
    case texts do
      %{^text => shared} -> {shared, texts}
      %{} -> {text, Map.put(texts, text, text)}
    end
  end

  defp required(row, column) do
    case row[column] do
      nil -> {:error, {:missing_value, column}}
      value -> {:ok, value}
    end
  end

  defp check_new(trips, id) when is_map_key(trips, id), do: {:error, :repeated_trip}
  defp check_new(_trips, _id), do: :ok

  defp direction_id(nil), do: {:ok, nil}
  defp direction_id("0"), do: {:ok, 0}
  defp direction_id("1"), do: {:ok, 1}
  defp direction_id(_other), do: {:error, :invalid_direction}

  defp headsign(nil), do: nil

  defp headsign(text) do
    case String.trim(text) do
      "" -> nil
      headsign -> headsign
    end
  end
end

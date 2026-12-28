defmodule Gobusgo.Gtfs.Position do
  @latitude_degrees_max 90
  @longitude_degrees_max 180

  @moduledoc """
  Reads the position a row of a feed gives. Everything here is pure.

  A row at latitude 0 and longitude 0, a place in the Atlantic, has no
  position: it is what a feed holds where nobody filled one in.
  """

  alias Gobusgo.Gtfs.Csv

  @type t :: %{lat: float(), lon: float()}

  @typedoc """
    * `{:missing_value, column}` — the row leaves a coordinate empty.
    * `{:invalid_coordinate, column}` — no number of degrees, or one off
      the globe.
    * `:no_position` — the row is at 0,0.
  """
  @type reason ::
          {:missing_value, String.t()} | {:invalid_coordinate, String.t()} | :no_position

  @doc "The position of `row`, whose latitude and longitude stand in the columns named."
  @spec read(Csv.row(), %{lat: String.t(), lon: String.t()}) :: {:ok, t()} | {:error, reason()}
  def read(row, %{lat: lat_column, lon: lon_column}) do
    with {:ok, lat} <- degrees(row, lat_column, @latitude_degrees_max),
         {:ok, lon} <- degrees(row, lon_column, @longitude_degrees_max) do
      if lat == 0 and lon == 0, do: {:error, :no_position}, else: {:ok, %{lat: lat, lon: lon}}
    end
  end

  defp degrees(row, column, degrees_max) do
    with {:ok, text} <- Csv.required(row, column) do
      case Float.parse(text) do
        {degrees, ""} when abs(degrees) <= degrees_max -> {:ok, degrees}
        _other -> {:error, {:invalid_coordinate, column}}
      end
    end
  end
end

defmodule Gobusgo.Region do
  @moduledoc """
  The regions an instance serves, one region per instance, each as data:
  its name, the name a page shows for it, its time zone, the point a search
  ranks by before it knows where the rider is, its magnetic declination, the
  providers listed for it, from which `Gobusgo.Credits` derives the sources
  it runs, and the segments its store is under. Everything here is pure.
  """

  alias Gobusgo.Assert
  alias Gobusgo.Credits
  alias Gobusgo.Credits.Entry

  @typedoc "The name of a region."
  @type name :: :puget_sound | :washington_dc

  @typedoc """
  A region: `time_zone` is a name of the IANA time zone database,
  `magnetic_declination_degrees` is east of true north, so a westward
  declination is negative, `search_center` is in degrees of WGS 84,
  `providers` are the entries of `Gobusgo.Credits.listed/1`, served or not,
  and `store_segments` are the segments between the root of the stored
  content and the region's store, none for a store at the root. No two
  regions have the same.
  """
  @type t :: %__MODULE__{
          name: name(),
          display_name: String.t(),
          time_zone: Calendar.time_zone(),
          search_center: %{lat: float(), lon: float()},
          magnetic_declination_degrees: float(),
          providers: [Entry.t()],
          store_segments: [String.t()]
        }

  @enforce_keys [
    :name,
    :display_name,
    :time_zone,
    :search_center,
    :magnetic_declination_degrees,
    :providers,
    :store_segments
  ]
  defstruct @enforce_keys

  @names [:puget_sound, :washington_dc]
  @time_zone_database Tz.TimeZoneDatabase

  # Magnetic declination at Seattle, 47.6062° N 122.3321° W, east of true
  # north: 14.86° ± 0.39° on 2026-11-08 by the World Magnetic Model of 2025,
  # from NOAA's declination calculator.
  # https://www.ngdc.noaa.gov/geomag/calculators/magcalc.shtml — checked 2026-11-08
  @puget_sound_declination_degrees 14.86

  # Magnetic declination at Washington DC, 38.9072° N 77.0369° W, east of
  # true north: -10.70° ± 0.36° on 2026-12-18 by the World Magnetic Model of
  # 2025, its coefficient file evaluated at sea level, which gives Seattle's
  # 14.86° ± 0.39° above for 2026-11-08.
  # https://www.ncei.noaa.gov/products/world-magnetic-model — checked 2026-12-18
  @washington_dc_declination_degrees -10.70

  @doc "The names of every region, in a fixed order."
  @spec names() :: [name(), ...]
  def names, do: @names

  @doc """
  The date on the calendar of `time_zone` at `now`. Raises for a zone the
  time zone database lacks.
  """
  @spec local_date(DateTime.t(), Calendar.time_zone()) :: Date.t()
  def local_date(%DateTime{} = now, time_zone) when is_binary(time_zone) do
    local = DateTime.shift_zone(now, time_zone, @time_zone_database)
    Assert.condition(match?({:ok, _local}, local), "no time zone is named #{time_zone}")
    {:ok, local} = local
    DateTime.to_date(local)
  end

  @doc """
  The region named `name`, which must be one of `names/0`.
  """
  @spec definition(name()) :: t()
  def definition(:puget_sound) do
    %__MODULE__{
      name: :puget_sound,
      display_name: "Puget Sound",
      time_zone: "America/Los_Angeles",
      # Downtown Seattle.
      search_center: %{lat: 47.6062, lon: -122.3321},
      magnetic_declination_degrees: @puget_sound_declination_degrees,
      providers: Credits.listed(:puget_sound),
      store_segments: []
    }
  end

  def definition(:washington_dc) do
    %__MODULE__{
      name: :washington_dc,
      display_name: "Washington DC",
      time_zone: "America/New_York",
      # Downtown Washington DC.
      search_center: %{lat: 38.9072, lon: -77.0369},
      magnetic_declination_degrees: @washington_dc_declination_degrees,
      providers: Credits.listed(:washington_dc),
      store_segments: ["washington_dc"]
    }
  end
end

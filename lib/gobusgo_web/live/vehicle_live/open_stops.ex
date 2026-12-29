defmodule GobusgoWeb.VehicleLive.OpenStops do
  @selected_count_max 1
  @favorite_count_max 6
  @check_interval_ms 30_000

  @moduledoc """
  The stops a vehicle page has open: their registration in the demand
  registry, which is what has a live arrival source fetch them, and the
  arrivals the page sends for each.

  A page opens a stop for each rider's favorite, at most
  #{@favorite_count_max}, and for the selected stop, the one the panel
  sheet's details view shows, at most #{@selected_count_max}.
  `open_count_max/0`, their sum, is the bound on the stops one page holds
  open, so the favorites and the selected stop always have room.

  A page keeps, per open stop, a hash of what it last sent for it and no
  arrival; `nil` stands for a stop it has sent nothing for.

  In a region with no live arrival source no view announces a change to a
  stop's departures, so a page checks its open stops each
  #{div(@check_interval_ms, 1_000)} seconds. The count of minutes of a
  scheduled departure is no change, since the browser counts it down itself,
  and the date in the region's zone is one.

  The calling process holds the registrations. An update is returned as the
  events to send and the hashes then kept.
  """

  alias Gobusgo.Demand
  alias Gobusgo.Transit.DemandKey
  alias Gobusgo.Transit.StopView
  alias GobusgoWeb.StopArrivals
  alias GobusgoWeb.TransitQuery

  @typedoc "The hash of what was last sent for each open stop, by stop identifier."
  @type t :: %{String.t() => non_neg_integer() | nil}

  @doc "The most stops a rider keeps as favorites."
  @spec favorite_count_max() :: pos_integer()
  def favorite_count_max, do: @favorite_count_max

  @doc "The most stops one page has open in the demand registry."
  @spec open_count_max() :: pos_integer()
  def open_count_max, do: @selected_count_max + @favorite_count_max

  @doc """
  Whether a page with `open_stops` checks them on a timer: while one is open
  in a region with no live arrival source.
  """
  @spec checked?(t()) :: boolean()
  def checked?(open_stops) when is_map(open_stops) do
    case map_size(open_stops) do
      0 -> false
      _open_count -> not TransitQuery.live_arrivals?()
    end
  end

  @doc "The time between two checks of a page's open stops."
  @spec check_interval_ms() :: pos_integer()
  def check_interval_ms, do: @check_interval_ms

  @doc """
  Registers the stop as open for the calling process: `:refused` for a stop
  that `TransitQuery.stop_presence/1` does not know, and `:busy` when the
  registry has no place for it or does not answer. A stop that can still
  come is opened, so a check of the open stops finds it once it has.
  """
  @spec open(String.t()) :: :ok | :refused | :busy
  def open(stop_id) when is_binary(stop_id) do
    case TransitQuery.stop_presence(stop_id) do
      :unknown ->
        :refused

      presence when presence in [:held, :unread] ->
        case registration(stop_id) do
          :ok -> :ok
          {:error, _bound_exceeded} -> :busy
          :registry_unavailable -> :busy
        end
    end
  end

  @doc """
  The position of `held_stop`, a stop of the stop view, or `refused` for
  `nil`, a stop the view does not hold.
  """
  @spec position(StopView.State.held_stop() | nil) ::
          %{lat: number(), lon: number()} | %{refused: true}
  def position(nil), do: %{refused: true}

  def position(%{stop: %{"lat" => lat, "lon" => lon}}) when is_number(lat) and is_number(lon),
    do: %{lat: lat, lon: lon}

  @doc "Ends the calling process's registration of the stop."
  @spec release(String.t()) :: :ok
  def release(stop_id) when is_binary(stop_id) do
    Demand.release(Demand, DemandKey.arrivals(stop_id))
  catch
    # A registry that is down holds no registration to release.
    :exit, _reason -> :ok
  end

  @doc """
  Registers every stop of `open_stops` for the calling process and returns
  the stops the registry refuses, in identifier order. A registry that does
  not answer refuses nothing.
  """
  @spec register(t()) :: [String.t()]
  def register(open_stops) when is_map(open_stops) do
    for stop_id <- Enum.sort(Map.keys(open_stops)),
        match?({:error, _bound_exceeded}, registration(stop_id)) do
      stop_id
    end
  end

  @doc """
  The events for the stops of `stop_ids`, each an open stop, in that order,
  and the hashes kept once they are sent. A stop gets an event when what the
  page shows for it differs from what was last sent. `options` are those of
  `GobusgoWeb.TransitQuery.stop_answer/2`.
  """
  @spec updates(%{open_stops: t(), stop_ids: [String.t()]}, Keyword.t()) ::
          %{events: [StopArrivals.t()], open_stops: t()}
  def updates(%{open_stops: open_stops, stop_ids: stop_ids}, options \\ [])
      when is_map(open_stops) and is_list(stop_ids) do
    updates =
      Enum.reduce(stop_ids, %{events: [], open_stops: open_stops}, fn stop_id, updates ->
        shown = TransitQuery.stop_arrivals(stop_id, options)
        version = shown |> compared() |> :erlang.phash2()

        case updates.open_stops do
          %{^stop_id => ^version} ->
            updates

          open_stops ->
            %{
              events: [shown | updates.events],
              open_stops: Map.put(open_stops, stop_id, version)
            }
        end
      end)

    %{updates | events: Enum.reverse(updates.events)}
  end

  # What of an answer is a change when it differs: all of a live one, whose
  # minutes move with its predictions, and all but the minutes of one from
  # the schedules.
  defp compared(%{schedule: schedule, arrivals: arrivals} = shown) do
    schedule =
      case schedule do
        %{departure: departure} -> %{schedule | departure: Map.delete(departure, :minutes)}
        schedule -> schedule
      end

    %{shown | schedule: schedule, arrivals: Enum.map(arrivals, &Map.delete(&1, :minutes))}
  end

  defp compared(shown), do: shown

  # A registry that is down or does not answer in time exits the call.
  defp registration(stop_id) do
    Demand.register(Demand, DemandKey.arrivals(stop_id))
  catch
    :exit, _reason -> :registry_unavailable
  end
end

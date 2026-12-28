defmodule Gobusgo.Gtfs.Agency do
  @moduledoc """
  The one agency of a feed, from its agency.txt. Everything here is pure.

  The agency goes by the name its provider's entry in
  `Gobusgo.Credits.TransitProviders` has, so a page names it one way. The
  name in the feed must hold that one, in any case, and a feed whose agency
  is another is refused.
  https://gtfs.org/documentation/schedule/reference/#agencytxt — checked 2026-12-27
  """

  alias Gobusgo.Credits.Entry
  alias Gobusgo.Credits.TransitProviders
  alias Gobusgo.Gtfs.Csv
  alias Gobusgo.Gtfs.Identifiers
  alias Gobusgo.Gtfs.ServiceDays

  @agency_file "agency.txt"

  @typedoc """
  The agency as `t:Gobusgo.Transit.AgencyRecords.agency/0` has it, without
  its coverage, and the `agency_id` that the feed's own files name it by,
  `nil` where the feed gives none.
  """
  @type t :: %{
          id: String.t(),
          feed_agency_id: String.t() | nil,
          name: String.t(),
          url: String.t(),
          timezone: String.t()
        }

  @typedoc """
  Why a row is refused, beside the reasons of `Gobusgo.Gtfs.Csv` and those of
  `t:Gobusgo.Gtfs.ServiceDays.error/0` for its time zone.

    * `{:missing_value, column}` — the row leaves a required field empty.
    * `{:other_agency, name}` — the name does not hold the provider's.
    * `:several_agencies` — the row is the second.
  """
  @type reason ::
          {:missing_value, String.t()}
          | {:other_agency, String.t()}
          | :several_agencies
          | ServiceDays.error()

  @typedoc "`{:no_row, file}` is a file with columns and nothing under them."
  @type error :: {:missing_file, String.t()} | {:no_row, String.t()} | Csv.error()

  @typedoc """
  The feed's identifier, the content of its files in chunks, by file name,
  and the service days its stop times have to count from.
  """
  @type request :: %{
          feed_id: String.t(),
          chunks: %{String.t() => Enumerable.t()},
          service_days: [ServiceDays.service_day()]
        }

  @doc "Reads the agency of a feed."
  @spec read(request()) :: {:ok, t()} | {:error, error()}
  def read(%{feed_id: feed_id, chunks: %{@agency_file => chunks}, service_days: service_days}) do
    context = %{provider: TransitProviders.entry(feed_id), service_days: service_days}

    table = %{
      name: @agency_file,
      chunks: chunks,
      required_columns: ["agency_name", "agency_url", "agency_timezone"],
      optional_columns: ["agency_id"]
    }

    case Csv.reduce_rows(table, nil, &put_agency(&1, &2, context)) do
      {:ok, nil} -> {:error, {:no_row, @agency_file}}
      {:ok, agency} -> {:ok, agency}
      {:error, _error} = error -> error
    end
  end

  def read(%{chunks: %{}}), do: {:error, {:missing_file, @agency_file}}

  defp put_agency(row, nil, %{provider: %Entry{} = provider, service_days: service_days}) do
    with {:ok, feed_name} <- Csv.required_text(row, "agency_name"),
         :ok <- check_name(feed_name, provider.name),
         {:ok, url} <- Csv.required_text(row, "agency_url"),
         :ok <- ServiceDays.check_time_zone(row["agency_timezone"], service_days) do
      {:ok,
       %{
         id: Identifiers.agency_id(provider.id),
         feed_agency_id: row["agency_id"],
         name: provider.name,
         url: url,
         timezone: row["agency_timezone"]
       }}
    end
  end

  defp put_agency(_row, %{}, _context), do: {:error, :several_agencies}

  defp check_name(feed_name, provider_name) do
    if String.contains?(String.downcase(feed_name), String.downcase(provider_name)) do
      :ok
    else
      {:error, {:other_agency, feed_name}}
    end
  end
end

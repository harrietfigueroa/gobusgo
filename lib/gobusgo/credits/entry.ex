defmodule Gobusgo.Credits.Entry do
  @moduledoc """
  One provider the application credits: who it is, what it is used for, the
  terms it publishes, and the state of the permission for each use.

    * `id` is unique among the entries of its datastore: lowercase letters,
      digits, and hyphens.
    * `kind` is `:transit`, a transit agency or a server of agencies' data;
      `:data`, any other source of data; `:software`, code a page ships; or
      `:algorithm`, a published method or format the application's own code
      follows.
    * `source_family` is the family of sources that reads the provider, or
      `nil` for one that no scheduled source reads.
    * `regions` names the regions the provider is listed for, or is `:every`.
    * `dataset` is the provider's own name for the data set that is read,
      where the credit names it.
    * `links` holds the provider's own site, its usage agreement, and its
      licenses. A provider that publishes no usage agreement has `nil`, and
      one that publishes no license has none. The site of an `:algorithm`
      known by its papers alone is the first of them.
    * `works` are the papers that describe an `:algorithm`, in the order they
      were published, none for an entry of another kind.
    * `credit` is the credit the terms require, word for word, with the
      address it links to, or `nil` where they require no wording.
    * `summary` is what the terms say, in the application's words, where a
      surface states it beside the credit.
    * `disclaimers` are the provider's own, word for word, each under its
      heading in the terms.
    * `provision` is what the sentence that credits a `:transit` entry
      needs, and `nil` for an entry of another kind.
    * `checked_on` is the date the terms were last read at their source.
    * `lock_names` are the entries of the vendored packages' lock file that a
      `:software` entry stands for, none for one that is not vendored.
  """

  alias Gobusgo.Credits.Permission
  alias Gobusgo.Region

  @type kind :: :transit | :data | :software | :algorithm

  @typedoc """
  A family of sources that reads providers: `:one_bus_away`, the OneBusAway
  requests; `:lime_seattle`, the Lime Seattle GBFS system;
  `:county_addresses`, the build of the counties' address points; and
  `:gtfs`, the static GTFS feeds of the agencies themselves.
  """
  @type source_family :: :one_bus_away | :lime_seattle | :county_addresses | :gtfs

  @type link :: %{name: String.t(), url: String.t()}

  @typedoc """
  A license: the name a page shows, its SPDX identifier, the address of its
  text, and the part of the entry it `covers`, or `nil` for all of it.
  """
  @type license :: %{
          name: String.t(),
          identifier: String.t(),
          url: String.t(),
          covers: String.t() | nil
        }

  @type links :: %{site: String.t(), usage_agreement: link() | nil, licenses: [license()]}

  @type credit :: %{text: String.t(), url: String.t()}

  @typedoc """
  A paper: its `authors` as a sentence names them, its title, the journal
  and year or the archive it was `published_in`, and its address.
  """
  @type work :: %{
          authors: String.t(),
          title: String.t(),
          published_in: String.t(),
          url: String.t()
        }

  @type disclaimer :: %{title: String.t(), text: String.t()}

  @typedoc """
  How a sentence credits a transit provider: how it names the `agencies`
  whose data the provider serves, `nil` for an agency that provides its own;
  and the words around the name of the usage agreement, `terms_lead` before
  it and `trail` after it, both `nil` for a provider that publishes none.
  """
  @type provision :: %{
          agencies: String.t() | nil,
          terms_lead: String.t() | nil,
          trail: String.t() | nil
        }

  @type t :: %__MODULE__{
          id: String.t(),
          kind: kind(),
          name: String.t(),
          used_for: String.t(),
          source_family: source_family() | nil,
          regions: [Region.name(), ...] | :every,
          dataset: String.t() | nil,
          links: links(),
          credit: credit() | nil,
          summary: String.t() | nil,
          disclaimers: [disclaimer()],
          provision: provision() | nil,
          checked_on: Date.t(),
          permissions: Permission.permissions(),
          lock_names: [String.t()],
          works: [work()]
        }

  @enforce_keys [:id, :kind, :name, :used_for, :links, :checked_on, :permissions]
  defstruct @enforce_keys ++
              [
                source_family: nil,
                regions: :every,
                dataset: nil,
                credit: nil,
                summary: nil,
                disclaimers: [],
                provision: nil,
                lock_names: [],
                works: []
              ]
end

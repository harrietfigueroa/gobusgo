defmodule Gobusgo.Credits.Entry do
  @moduledoc """
  One provider the application credits: who it is, what it is used for, the
  terms it is used under, and what those terms permit.

    * `id` is unique among the entries of its datastore: lowercase letters,
      digits, and hyphens.
    * `kind` is `:data`, a source of data, or `:software`, code a page ships.
    * `source_family` is the family of `Gobusgo.Region` that reads the
      provider, or `nil` for one every region uses.
    * `dataset` is the provider's own name for the data set that is read,
      where the credit names it.
    * `links` holds the provider's own site, its usage agreement, and its
      licenses. A provider that publishes no usage agreement has `nil`, and
      one that publishes no license has none.
    * `credit` is the credit the terms require, word for word, with the
      address it links to, or `nil` where they require no wording.
    * `summary` is what the terms say, in the application's words, where a
      surface states it beside the credit.
    * `disclaimers` are the provider's own, word for word, each under its
      heading in the terms.
    * `checked_on` is the date the terms were last read at their source.
    * `lock_names` are the entries of the vendored packages' lock file that a
      `:software` entry stands for, none for one that is not vendored.
  """

  alias Gobusgo.Credits.Permission
  alias Gobusgo.Region

  @type kind :: :data | :software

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

  @type disclaimer :: %{title: String.t(), text: String.t()}

  @type t :: %__MODULE__{
          id: String.t(),
          kind: kind(),
          name: String.t(),
          used_for: String.t(),
          source_family: Region.source_family() | nil,
          dataset: String.t() | nil,
          links: links(),
          credit: credit() | nil,
          summary: String.t() | nil,
          disclaimers: [disclaimer()],
          checked_on: Date.t(),
          permissions: Permission.permissions(),
          lock_names: [String.t()]
        }

  @enforce_keys [:id, :kind, :name, :used_for, :links, :checked_on, :permissions]
  defstruct @enforce_keys ++
              [
                source_family: nil,
                dataset: nil,
                credit: nil,
                summary: nil,
                disclaimers: [],
                lock_names: []
              ]
end

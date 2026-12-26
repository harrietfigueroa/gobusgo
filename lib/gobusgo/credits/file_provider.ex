defmodule Gobusgo.Credits.FileProvider do
  @moduledoc """
  A provider as a published file names it, so whoever holds the file knows
  whose data it was built from and which terms that provider publishes for
  it. Everything here is pure.

  Each is a map with string keys, in the form the file's JSON holds:

    * `"id"` and `"name"` are the entry's.
    * `"credit"` is the credit the provider's terms require, word for word,
      as its `"text"` and the `"url"` it links to, or `nil` where they
      require no wording.
    * `"terms"` is the `"name"` and the `"url"` of the provider's usage
      agreement, the one the provider publishes for its data, or `nil` for a
      provider that publishes none. Naming it says nothing of whether the
      provider has permitted a use.
  """

  alias Gobusgo.Assert
  alias Gobusgo.Credits.Entry

  @type t :: %{String.t() => String.t() | %{String.t() => String.t()} | nil}

  @doc """
  The providers of `entries`, in their order. Raises for an empty list: a
  file that holds transit data was built from some provider's.
  """
  @spec list([Entry.t(), ...]) :: [t(), ...]
  def list(entries) when is_list(entries) do
    Assert.condition(entries != [], "a file of transit data names at least one provider")
    Enum.map(entries, &provider/1)
  end

  defp provider(%Entry{id: id, name: name, credit: credit, links: links}) do
    %{
      "id" => id,
      "name" => name,
      "credit" => credit(credit),
      "terms" => terms(links.usage_agreement)
    }
  end

  defp credit(nil), do: nil
  defp credit(%{text: text, url: url}), do: %{"text" => text, "url" => url}

  defp terms(nil), do: nil
  defp terms(%{name: name, url: url}), do: %{"name" => name, "url" => url}
end

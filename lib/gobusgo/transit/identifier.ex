defmodule Gobusgo.Transit.Identifier do
  alias Gobusgo.Filter

  @list_separator ","
  @bytes_max Filter.value_bytes_max()

  @moduledoc """
  The rule an agency or route identifier keeps so that a filter can name it.
  Everything here is pure.

  An identifier is filterable when it is a non-empty string of at most
  #{@bytes_max} bytes, the longest value `Gobusgo.Filter` accepts, that
  holds no comma, which separates identifiers in a text that lists several.
  """

  alias Gobusgo.Assert

  @doc "Whether `value` is a filterable identifier."
  @spec filterable?(term()) :: boolean()
  def filterable?(""), do: false

  def filterable?(value) when is_binary(value) and byte_size(value) <= @bytes_max do
    :binary.match(value, @list_separator) == :nomatch
  end

  def filterable?(_value), do: false

  @doc "Whether `value` is a filterable identifier, or `nil` for none."
  @spec filterable_or_nil?(term()) :: boolean()
  def filterable_or_nil?(nil), do: true
  def filterable_or_nil?(value), do: filterable?(value)

  @doc """
  Raises `Gobusgo.Assert.AssertionError`, whose message starts with `name`,
  unless `value` is a filterable identifier.
  """
  @spec assert_filterable(term(), String.t()) :: :ok
  def assert_filterable(value, name) when is_binary(name) do
    Assert.condition(
      filterable?(value),
      "#{name} must be a non-empty string of at most #{@bytes_max} bytes with no comma," <>
        " got: #{inspect(value)}"
    )
  end
end

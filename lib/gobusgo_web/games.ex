defmodule GobusgoWeb.Games do
  @moduledoc """
  The games the vehicle page offers in its Games tab, in display order, from
  the `:games` list of the `GobusgoWeb.Games` application environment, which
  names none where it is unset.

  A game is its `name`, which the page's element identifiers hold and the
  browser finds the game by, its `title`, the text a rider reads, and its
  `icon_path`, the path data of its icon on a 24-unit square, drawn as
  strokes. A game without one of them, a name of other than lowercase
  letters, digits, and hyphens, and a name held twice raise
  `Gobusgo.Assert.AssertionError` as the programmer errors they are.
  """

  alias Gobusgo.Assert

  @type game :: %{name: String.t(), title: String.t(), icon_path: String.t()}

  @fields [:name, :title, :icon_path]
  @name_pattern ~r/\A[a-z][a-z0-9-]*\z/

  @doc "The registered games, in display order."
  @spec registered() :: [game()]
  def registered do
    games = :gobusgo |> Application.get_env(__MODULE__, []) |> Keyword.get(:games, [])
    Enum.each(games, &assert_game/1)
    names = Enum.map(games, & &1.name)
    Assert.condition(names == Enum.uniq(names), "duplicate game name in: #{inspect(names)}")
    games
  end

  defp assert_game(game) do
    for field <- @fields do
      text = Map.get(game, field)
      Assert.condition(is_binary(text), "#{field} is no text in the game #{inspect(game)}")
      Assert.condition(String.trim(text) != "", "#{field} is blank in the game #{inspect(game)}")
    end

    Assert.condition(game.name =~ @name_pattern, "invalid game name: #{inspect(game.name)}")
  end
end

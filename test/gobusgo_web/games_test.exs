defmodule GobusgoWeb.GamesTest do
  # Sets the setting of the registered games and reads them back, and checks
  # that a setting no page can show is refused. The setting is global, hence
  # the non-async case.
  use ExUnit.Case, async: false

  alias Gobusgo.Assert.AssertionError
  alias Gobusgo.Test.AppEnv
  alias GobusgoWeb.Games

  @first %{name: "first-game", title: "First Game", icon_path: "M3 3H21V21H3Z"}
  @second %{name: "second", title: "Second", icon_path: "M3 12H21"}

  defp register(games), do: AppEnv.put(Games, games: games)

  test "a setting that names no games registers none" do
    AppEnv.put(Games, [])

    assert Games.registered() == []
  end

  test "the registered games keep the setting's order" do
    register([@second, @first])

    assert Games.registered() == [@second, @first]
  end

  for {description, invalid} <- [
        {"a name with a space", %{name: "first game"}},
        {"a name with an uppercase letter", %{name: "First"}},
        {"an empty name", %{name: ""}},
        {"a blank title", %{title: "  "}},
        {"a blank icon", %{icon_path: " "}},
        {"a title that is no text", %{title: nil}}
      ] do
    test "refuses #{description}" do
      register([Map.merge(@first, unquote(Macro.escape(invalid)))])

      assert_raise AssertionError, &Games.registered/0
    end
  end

  test "refuses a game with no icon" do
    register([Map.delete(@first, :icon_path)])

    assert_raise AssertionError, &Games.registered/0
  end

  test "refuses two games of one name" do
    register([@first, %{@second | name: @first.name}])

    assert_raise AssertionError, &Games.registered/0
  end
end

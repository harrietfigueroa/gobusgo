defmodule GobusgoWeb.VehicleLiveGamesTest do
  # Mounts the vehicle page with Phoenix.LiveViewTest with and without
  # registered games, over a basemap manifest the test writes to its
  # temporary directory. The games and the basemap directory are application
  # configuration, global state, hence the non-async case. The browser opens
  # the games, so these tests observe what the server renders: the Games tab
  # and its rows, the window, and what a patch leaves to the browser.
  use ExUnit.Case, async: false

  import Phoenix.ConnTest
  import Phoenix.LiveViewTest

  alias Gobusgo.Test.AppEnv
  alias GobusgoWeb.Games

  @moduletag :tmp_dir
  @moduletag capture_log: true

  @endpoint GobusgoWeb.Endpoint
  @window "dialog#game-window"
  @bounds %{"south" => 47.0, "west" => -123.0, "north" => 48.0, "east" => -122.0}
  @manifest %{
    "snapshot" => "20261004",
    "archives" => [%{"name" => "basemap-20261004-01.pmtiles", "bounds" => @bounds}],
    "agencies" => []
  }
  @games [
    %{name: "first-game", title: "First Game", icon_path: "M3 3H21V21H3Z"},
    %{name: "second", title: "Second", icon_path: "M3 12H21"}
  ]

  setup %{tmp_dir: tmp_dir} do
    AppEnv.put(:basemap, dir: tmp_dir)
  end

  defp write_manifest(%{tmp_dir: tmp_dir}) do
    File.write!(Path.join(tmp_dir, "manifest.json"), JSON.encode!(@manifest))
  end

  defp register_games(_context), do: AppEnv.put(Games, games: @games)

  defp vehicle_page do
    {:ok, view, _html} = live(build_conn(), "/vehicles")
    view
  end

  defp query(view, selector) do
    view |> render() |> LazyHTML.from_fragment() |> LazyHTML.query(selector)
  end

  defp attribute(view, selector, name) do
    [value] = view |> query(selector) |> LazyHTML.attribute(name)
    value
  end

  defp texts(view, selector) do
    view |> query(selector) |> Enum.map(&LazyHTML.text/1)
  end

  # The identifiers of the page's top-level elements, in document order.
  defp main_ids(view) do
    view |> query("main > *") |> Enum.flat_map(&LazyHTML.attribute(&1, "id"))
  end

  defp refute_games(view) do
    refute has_element?(view, "#panel-tab-games")
    refute has_element?(view, "#panel-games")
    refute has_element?(view, @window)
    refute has_element?(view, "[id^=games-prompt]")
    refute has_element?(view, "[id^=high-scores]")
  end

  test "a page with no registered game holds no tab, no panel, no window, and no prompt",
       context do
    write_manifest(context)
    AppEnv.put(Games, games: [])

    refute_games(vehicle_page())
  end

  test "a page with no basemap holds no tab, no panel, no window, and no prompt" do
    AppEnv.put(Games, games: @games)

    refute_games(vehicle_page())
  end

  describe "with registered games" do
    setup [:write_manifest, :register_games]

    test "the Games tab stands between Alerts and Settings" do
      labels = texts(vehicle_page(), "[role=tab] [data-tab-label]")

      assert Enum.take(labels, -3) == ["Alerts", "Games", "Settings"]
    end

    test "the Games tab draws an icon hidden from assistive technology" do
      assert has_element?(vehicle_page(), "#panel-tab-games svg[aria-hidden=true]")
    end

    test "the list of games has the hook that opens the window" do
      assert attribute(vehicle_page(), "#games", "phx-hook") == "GameWindow"
    end

    test "the panel lists the games' titles in the registered order" do
      titles = texts(vehicle_page(), "#panel-games #games button [data-game-title]")

      assert titles == ["First Game", "Second"]
    end

    test "each game's button names its game" do
      view = vehicle_page()

      for %{name: name, title: title} <- @games do
        button = "#game-row-#{name} button#game-open-#{name}[type=button][data-game='#{name}']"
        assert has_element?(view, button, title)
      end
    end

    test "each game's button draws its game's icon hidden from assistive technology" do
      view = vehicle_page()

      for %{name: name, icon_path: icon_path} <- @games do
        icon = "#game-open-#{name} svg.game-row-icon[aria-hidden=true] path"
        assert attribute(view, icon, "d") == icon_path
      end
    end

    test "each game's button holds its title and no other text element" do
      view = vehicle_page()

      for %{name: name, title: title} <- @games do
        [text] = texts(view, "#game-open-#{name}")
        assert String.trim(text) == title
        refute has_element?(view, "#game-open-#{name} :not(svg, svg *, [data-game-title])")
      end
    end

    test "whether a game's row is hidden is left to the browser across patches" do
      view = vehicle_page()

      for %{name: name} <- @games do
        commands = view |> attribute("#game-row-#{name}", "phx-mounted") |> JSON.decode!()
        assert [["ignore_attrs", %{"attrs" => ["hidden"]}]] = commands
      end
    end

    test "the window is a named dialog that starts closed" do
      view = vehicle_page()

      assert attribute(view, @window, "aria-label") == "Game"
      refute has_element?(view, @window <> "[open]")
    end

    test "the list ends with a hidden line that asks for a reload, left to the browser" do
      view = vehicle_page()

      assert [text] = texts(view, "#panel-games #games-reload[hidden]")
      assert String.trim(text) == "Reload the page to play the games."

      commands = view |> attribute("#games-reload", "phx-mounted") |> JSON.decode!()
      assert [["ignore_attrs", %{"attrs" => ["hidden"]}]] = commands
    end

    # The map's first element has an identifier of its basemap, and LiveView
    # moves the elements after one whose identifier changes.
    for id <- ["game-window", "games-prompt", "games-prompt-live-region"] do
      test "##{id} stands before the map's elements" do
        ids = main_ids(vehicle_page())

        index = Enum.find_index(ids, &(&1 == unquote(id)))
        map_index = Enum.find_index(ids, &String.starts_with?(&1, "basemap-"))
        assert index < map_index
      end
    end

    # LiveView moves the elements after one a patch adds, as it adds the
    # window to a page left open across the release of the first game.
    test "the window stands after the credits popup" do
      ids = main_ids(vehicle_page())

      popup_index = Enum.find_index(ids, &(&1 == "credits-dialog"))
      window_index = Enum.find_index(ids, &(&1 == "game-window"))
      assert popup_index < window_index
    end

    test "the window stands outside the sheet" do
      view = vehicle_page()

      assert has_element?(view, "main > " <> @window)
      refute has_element?(view, "#panel-sheet dialog")
    end

    test "the window is left to the browser across patches" do
      assert has_element?(vehicle_page(), @window <> "[phx-update=ignore]")
    end

    test "the window holds a close button and an empty element for the games" do
      view = vehicle_page()

      close = @window <> " > button#game-window-close[type=button]"
      assert attribute(view, close, "aria-label") == "Close the game"
      assert texts(view, @window <> " > #game-window-sessions") == [""]
    end

    test "the prompt is hidden and left to its hook across patches" do
      assert has_element?(
               vehicle_page(),
               "section#games-prompt[hidden][phx-update=ignore][phx-hook=GamesPrompt]"
             )
    end

    test "the prompt is named by its title and says what the games are for" do
      view = vehicle_page()

      assert attribute(view, "#games-prompt", "aria-labelledby") == "games-prompt-title"
      assert texts(view, "#games-prompt p") == ["Games now available", "Play one while you wait."]
    end

    test "the prompt has a button to the games and one that dismisses it" do
      view = vehicle_page()

      assert texts(view, "#games-prompt > button#games-prompt-open[type=button]") == ["See games"]
      dismiss = "#games-prompt > button#games-prompt-dismiss[type=button]"
      assert attribute(view, dismiss, "aria-label") == "Dismiss"
    end

    test "the prompt is read from an empty live region outside it" do
      view = vehicle_page()

      region = "main > ##{attribute(view, "#games-prompt", "data-announcer-id")}"
      assert attribute(view, region, "aria-live") == "polite"
      assert has_element?(view, region <> "[role=status][phx-update=ignore]:not([hidden])")
      assert [text] = texts(view, region)
      assert String.trim(text) == ""
    end

    test "the list of games says that the page answers the high score events" do
      assert has_element?(vehicle_page(), "ul#games[data-high-scores]")
    end

    test "no element of the games is bound to a server event" do
      view = vehicle_page()

      refute has_element?(view, "#panel-tab-games[phx-click]")
      refute has_element?(view, "#panel-games [phx-click]")
      refute has_element?(view, @window <> " [phx-click]")
      refute has_element?(view, "#games-prompt [phx-click]")
    end

    test "the High scores button stands under the list of games and outside it" do
      view = vehicle_page()

      button = "#panel-games > #games ~ #high-scores-tab > button#high-scores-open[type=button]"
      assert [text] = texts(view, button)
      assert String.trim(text) == "High scores"
      refute has_element?(view, "#games #high-scores-open")
    end

    # A page with no script, and one of a script that knows no high scores,
    # leaves both as they are rendered.
    test "the button and the line about a score are hidden until the browser shows them" do
      view = vehicle_page()

      assert has_element?(view, "#high-scores-open[hidden]")
      assert has_element?(view, "#high-scores-offer[hidden]")
    end

    test "the button and the line about a score are left to the browser across patches" do
      view = vehicle_page()

      assert has_element?(view, "#high-scores-tab[phx-update=ignore] #high-scores-open")
      assert has_element?(view, "#high-scores-tab[phx-update=ignore] #high-scores-offer")
    end

    test "the line about a score stands before the High scores button, with a button of its own" do
      view = vehicle_page()

      offer = "#high-scores-offer:has(~ #high-scores-open)"
      assert [text] = texts(view, offer <> " > button#high-scores-offer-open[type=button]")
      assert String.trim(text) == "Add your initials"
    end

    test "the line's button is described by the line" do
      view = vehicle_page()

      id = attribute(view, "#high-scores-offer-open", "aria-describedby")
      assert texts(view, "#high-scores-offer > p##{id}") == ["You have a score for the top ten"]
    end

    test "the line about a score is no live region" do
      view = vehicle_page()

      refute has_element?(view, "#panel-games [role=status]")
      refute has_element?(view, "#panel-games [aria-live]")
    end
  end
end

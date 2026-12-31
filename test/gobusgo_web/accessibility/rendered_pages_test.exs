defmodule GobusgoWeb.RenderedPagesTest do
  # Renders each browser page and state the server renders, checks it
  # against Gobusgo.Test.Accessibility, and writes it to tools/lint/rendered/ for
  # html-eslint, which reads the files in the accessibility CI job. The
  # vehicle page with a basemap reads a manifest the test writes to its
  # temporary directory and names as the basemap directory, hence the
  # non-async case. What the browser builds after it connects is not here.
  # The Games tab, its window, and the prompt about the games are rendered
  # with sample games, the window once with the `open` attribute the browser
  # sets, and the prompt and what the tab offers of the high scores once each
  # without the `hidden` one it removes.
  use ExUnit.Case, async: false

  import Phoenix.ConnTest

  alias Gobusgo.Test.Accessibility
  alias Gobusgo.Test.AppEnv
  alias GobusgoWeb.Games

  @moduletag :tmp_dir
  @moduletag capture_log: true

  @endpoint GobusgoWeb.Endpoint
  @output_dir Path.expand("../../../tools/lint/rendered", __DIR__)
  @archive "basemap-20261004-01.pmtiles"
  @bounds %{"south" => 9.0, "west" => 9.0, "north" => 12.0, "east" => 12.5}
  @manifest %{
    "snapshot" => "20261004",
    "archives" => [%{"name" => @archive, "bounds" => @bounds}],
    "agencies" => [%{"agencyId" => "1", "archive" => @archive, "bounds" => @bounds}]
  }

  # A page links the donation address where one is set, so the pages are
  # rendered with one.
  @donation_url "https://ko-fi.com/example"

  @games [
    %{name: "first-game", title: "First Game", icon_path: "M3 3H21V21H3Z"},
    %{name: "second", title: "Second", icon_path: "M3 12H21"}
  ]

  # The rules each page still breaks, each with the issue that fixes it. A
  # page must still break every rule it lists, so the fix removes its entry.
  @known_failures %{}

  setup %{tmp_dir: tmp_dir} do
    configured_basemap = Application.fetch_env!(:gobusgo, :basemap)
    configured_donation = Application.get_env(:gobusgo, :donation)
    Application.put_env(:gobusgo, :basemap, dir: tmp_dir)
    Application.put_env(:gobusgo, :donation, url: @donation_url)

    on_exit(fn ->
      Application.put_env(:gobusgo, :basemap, configured_basemap)
      Application.put_env(:gobusgo, :donation, configured_donation)
    end)

    File.mkdir_p!(@output_dir)
    :ok
  end

  defp write_manifest(tmp_dir) do
    File.write!(Path.join(tmp_dir, "manifest.json"), JSON.encode!(@manifest))
  end

  # Writes the page for html-eslint and checks it here, less its known
  # failures.
  defp check(name, html) do
    File.write!(Path.join(@output_dir, name <> ".html"), html)
    known = Map.get(@known_failures, name, %{})
    violations = Accessibility.violations(html)
    {listed, unlisted} = Enum.split_with(violations, &known_failure?(known, &1))
    listed_rules = listed |> Enum.map(&elem(&1, 0)) |> Enum.uniq() |> Enum.sort()

    assert unlisted == []
    assert listed_rules == known |> Map.keys() |> Enum.sort()
  end

  defp known_failure?(known, {rule, _detail}), do: Map.has_key?(known, rule)

  defp page(path), do: build_conn() |> get(path) |> html_response(200)

  defp title(html) do
    html |> LazyHTML.from_document() |> LazyHTML.query("head title") |> LazyHTML.text()
  end

  # Each page's title names it, so a rider tells its tab, its window, and
  # its history entry from the others.
  for {path, expected} <- [
        {"/", "Gobusgo"},
        {"/agencies", "Agencies · Gobusgo"},
        {"/vehicles", "Vehicle map · Gobusgo"}
      ] do
    test "#{path} is titled #{expected}" do
      assert title(page(unquote(path))) == unquote(expected)
    end
  end

  test "the vehicle page with a basemap is titled Vehicle map · Gobusgo", %{tmp_dir: tmp_dir} do
    write_manifest(tmp_dir)

    assert title(page("/vehicles")) == "Vehicle map · Gobusgo"
  end

  test "the home page" do
    check("home", page("/"))
  end

  test "the agencies page" do
    check("agencies", page("/agencies"))
  end

  test "the vehicle page without a basemap" do
    check("vehicles-no-basemap", page("/vehicles"))
  end

  describe "the vehicle page with a basemap" do
    setup %{tmp_dir: tmp_dir} do
      write_manifest(tmp_dir)
    end

    test "with no filter" do
      check("vehicles", page("/vehicles"))
    end

    test "with a filter by agency and route" do
      check("vehicles-filtered", page("/vehicles?agency=1&route=1_100479"))
    end

    test "with a refused filter" do
      check("vehicles-refused-filter", page("/vehicles?agency[x]=1"))
    end

    test "with games" do
      AppEnv.put(Games, games: @games)

      check("vehicles-games", page("/vehicles"))
    end

    test "with the window of the games open" do
      AppEnv.put(Games, games: @games)
      closed = page("/vehicles")

      open =
        String.replace(closed, ~s(<dialog id="game-window"), ~s(<dialog open id="game-window"))

      assert open != closed
      check("vehicles-game-window", open)
    end

    test "with the prompt about the games shown" do
      AppEnv.put(Games, games: @games)
      hidden = page("/vehicles")
      shown = String.replace(hidden, ~r/(<section id="games-prompt"[^>]*) hidden/, "\\1")

      assert shown != hidden
      check("vehicles-games-prompt", shown)
    end

    test "with the High scores button and the line about a score shown" do
      AppEnv.put(Games, games: @games)
      hidden = page("/vehicles")

      with_button = String.replace(hidden, ~r/(<button id="high-scores-open"[^>]*) hidden/, "\\1")

      with_line =
        String.replace(with_button, ~r/(<div id="high-scores-offer"[^>]*) hidden/, "\\1")

      assert with_button != hidden
      assert with_line != with_button
      check("vehicles-high-scores", with_line)
    end
  end

  for status <- [404, 500] do
    test "the #{status} error page" do
      html =
        "#{unquote(status)}.html"
        |> GobusgoWeb.ErrorHTML.render(%{status: unquote(status)})
        |> Phoenix.HTML.Safe.to_iodata()
        |> IO.iodata_to_binary()

      check("error-#{unquote(status)}", html)
    end
  end
end

defmodule GobusgoWeb.GamesPanel do
  @moduledoc """
  The three parts of a map page that offer the games: the list the Games
  tab holds, one button per game; the window a game is played in, a modal
  dialog that covers the viewport below the `md` breakpoint and stands in
  the middle of it from that breakpoint up; and the prompt that says once
  that there are games.

  Which games there are is the server's, from the games the list is given.
  The rest is the browser's, across patches: whether a game's row is hidden,
  whether the line that asks for a reload is, the text of a game's status
  line, whether the window is open, its name, and what it holds. The list's
  `GameWindow` hook does all of it. Whether the prompt is shown is its
  `GamesPrompt` hook's. No part sends the server an event.
  """

  use Phoenix.Component

  alias Phoenix.LiveView.JS

  @doc """
  The list of `games`, each a `GobusgoWeb.Games.game/0`, in display order. A
  game named `name` has the row `game-row-<name>`, the button
  `game-open-<name>`, whose `data-game` is the name, and in it the empty
  status line `game-status-<name>`.

  The line `games-reload` under the list is hidden. The browser shows it on a
  page whose script holds none of the games, as one left open across a
  release can be.
  """
  attr :games, :list, required: true

  def list(assigns) do
    ~H"""
    <ul id="games" class="game-rows" phx-hook="GameWindow">
      <li
        :for={game <- @games}
        id={"game-row-" <> game.name}
        phx-mounted={JS.ignore_attributes(["hidden"])}
      >
        <button
          id={"game-open-" <> game.name}
          type="button"
          class="game-row"
          data-game={game.name}
        >
          <svg aria-hidden="true" class="game-row-icon" viewBox="0 0 24 24">
            <path d={game.icon_path} />
          </svg>
          <span class="game-row-text">
            <span class="game-row-title" data-game-title>{game.title}</span>
            <span id={"game-status-" <> game.name} class="game-row-status" phx-update="ignore"></span>
          </span>
          <svg aria-hidden="true" class="game-row-chevron" viewBox="0 0 24 24">
            <path d="M9 5 L16 12 L9 19" />
          </svg>
        </button>
      </li>
    </ul>
    <p id="games-reload" hidden phx-mounted={JS.ignore_attributes(["hidden"])}>
      Reload the page to play the games.
    </p>
    """
  end

  @doc """
  The window, closed, with its close button and the empty element the
  browser puts each game's own element in. The close button stands in the
  window's top right corner, over that element, so a game leaves
  `--game-window-close-room` free at the end of its first line.
  """
  def window(assigns) do
    ~H"""
    <dialog id="game-window" class="game-window" aria-label="Game" phx-update="ignore">
      <button
        id="game-window-close"
        type="button"
        class="close-button game-window-close"
        aria-label="Close the game"
      ></button>
      <div id="game-window-sessions" class="game-window-sessions"></div>
    </dialog>
    """
  end

  @doc """
  The prompt that says games are available, hidden, with a button that opens
  the Games tab and one that dismisses the prompt, and after it the empty
  live region its text is read from, which is always in the page, since a
  screen reader reads what is written into a region it already knows.
  """
  def prompt(assigns) do
    ~H"""
    <section
      id="games-prompt"
      class="surface games-prompt"
      aria-labelledby="games-prompt-title"
      data-announcer-id="games-prompt-live-region"
      phx-hook="GamesPrompt"
      phx-update="ignore"
      hidden
    >
      <div class="games-prompt-text">
        <p id="games-prompt-title" class="games-prompt-title">Games now available</p>
        <p>Play one while you wait.</p>
      </div>
      <button id="games-prompt-open" type="button" class="games-prompt-open">See games</button>
      <button
        id="games-prompt-dismiss"
        type="button"
        class="close-button games-prompt-dismiss"
        aria-label="Dismiss"
      ></button>
    </section>
    <p
      id="games-prompt-live-region"
      class="sr-only"
      role="status"
      aria-live="polite"
      phx-update="ignore"
    >
    </p>
    """
  end
end

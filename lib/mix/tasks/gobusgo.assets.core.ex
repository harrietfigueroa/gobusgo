defmodule Mix.Tasks.Gobusgo.Assets.Core do
  @shortdoc "Builds the core's WebAssembly modules into the built assets"

  @moduledoc """
  Builds the WebAssembly bindings of the core under `core/`, the core's and
  the games', and writes each module with its JavaScript loader into the
  built assets: `core/gobusgo_core.js` and `games/gobusgo_games.js`, each
  with its module beside it.

      mix gobusgo.assets.core

  It runs `cargo build` for the `wasm32-unknown-unknown` target in release,
  then `wasm-bindgen` over each module. Both executables have to be on the
  `PATH`: rustup installs the toolchain `core/rust-toolchain.toml` pins, and
  mise the `wasm-bindgen` version `mise.toml` pins. `mix assets.build` and
  `mix assets.deploy` run this task. It takes no arguments, does not start the
  application, and exits with a failure when either command fails.
  """

  use Mix.Task

  @workspace_dir "core"
  @target "wasm32-unknown-unknown"
  @release_dir "core/target/wasm32-unknown-unknown/release"
  @assets_dir "priv/static/assets"
  @bindings [
    %{
      crate: "gobusgo-core-wasm",
      module: "gobusgo_core_wasm.wasm",
      built_dir: "core",
      out_name: "gobusgo_core"
    },
    %{
      crate: "gobusgo-games-wasm",
      module: "gobusgo_games_wasm.wasm",
      built_dir: "games",
      out_name: "gobusgo_games"
    }
  ]

  @impl Mix.Task
  def run([]) do
    packages = Enum.flat_map(@bindings, &["--package", &1.crate])

    run_command(
      "cargo",
      ["build", "--locked", "--release"] ++ packages ++ ["--target", @target],
      cd: @workspace_dir
    )

    Enum.each(@bindings, &write_module/1)
  end

  def run(_arguments) do
    Mix.raise("mix gobusgo.assets.core takes no arguments")
  end

  defp write_module(binding) do
    # `--target web` writes an ES module a browser loads without a bundler,
    # whose default initialization fetches the WebAssembly from beside the
    # module's own address. The module drops its name and producers sections,
    # which name its functions and its compilers for a debugger and run nothing.
    # https://rustwasm.github.io/docs/wasm-bindgen/reference/deployment.html — checked 2026-11-13
    # Both flags are those `wasm-bindgen --help` of 0.2.130 lists — checked 2026-11-14
    run_command(
      "wasm-bindgen",
      [
        "--target",
        "web",
        "--no-typescript",
        "--remove-name-section",
        "--remove-producers-section",
        "--out-dir",
        Path.join(@assets_dir, binding.built_dir),
        "--out-name",
        binding.out_name,
        Path.join(@release_dir, binding.module)
      ],
      []
    )
  end

  defp run_command(executable, arguments, options) do
    case System.find_executable(executable) do
      nil ->
        Mix.raise("mix gobusgo.assets.core needs #{executable} on the PATH")

      path ->
        command_options =
          Keyword.merge([stderr_to_stdout: true, into: IO.stream(:stdio, :line)], options)

        case System.cmd(path, arguments, command_options) do
          {_output, 0} -> :ok
          {_output, status} -> Mix.raise("#{executable} exited with status #{status}")
        end
    end
  end
end

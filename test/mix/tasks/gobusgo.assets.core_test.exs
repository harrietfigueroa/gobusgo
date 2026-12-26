defmodule Mix.Tasks.Gobusgo.Assets.CoreTest do
  # Runs the task with stand-ins for cargo and wasm-bindgen, shell scripts that
  # write their arguments to a file under the test's directory and build
  # nothing, so the test needs neither tool and leaves the built assets alone.
  # That the modules load is what `core_binding_check.mjs` checks. The `PATH` is
  # the process's own, so the tests run one at a time.
  use ExUnit.Case, async: false

  alias Mix.Tasks.Gobusgo.Assets.Core

  @moduletag :tmp_dir

  setup %{tmp_dir: tmp_dir} do
    path = System.get_env("PATH")
    on_exit(fn -> System.put_env("PATH", path) end)
    System.put_env("PATH", tmp_dir)

    {:ok, log: Path.join(tmp_dir, "commands.log")}
  end

  defp stand_in(%{tmp_dir: tmp_dir, log: log}, name, status \\ 0) do
    path = Path.join(tmp_dir, name)
    File.write!(path, "#!/bin/sh\necho \"#{name} $*\" >> '#{log}'\nexit #{status}\n")
    File.chmod!(path, 0o755)
  end

  defp commands(log), do: log |> File.read!() |> String.split("\n", trim: true)

  test "both bindings are built and each module is written to its own directory", context do
    stand_in(context, "cargo")
    stand_in(context, "wasm-bindgen")

    Core.run([])

    assert [cargo, core, games] = commands(context.log)
    assert cargo =~ "--package gobusgo-core-wasm --package gobusgo-games-wasm"
    assert core =~ "--out-dir priv/static/assets/core --out-name gobusgo_core "
    assert core =~ "/gobusgo_core_wasm.wasm"
    assert games =~ "--out-dir priv/static/assets/games --out-name gobusgo_games "
    assert games =~ "/gobusgo_games_wasm.wasm"
  end

  test "a build that fails writes no module", context do
    stand_in(context, "cargo", 101)
    stand_in(context, "wasm-bindgen")

    assert_raise Mix.Error, "cargo exited with status 101", fn -> Core.run([]) end
    assert [_cargo] = commands(context.log)
  end

  test "a missing command is named" do
    assert_raise Mix.Error, "mix gobusgo.assets.core needs cargo on the PATH", fn ->
      Core.run([])
    end
  end

  test "an argument is refused" do
    assert_raise Mix.Error, "mix gobusgo.assets.core takes no arguments", fn ->
      Core.run(["games"])
    end
  end
end

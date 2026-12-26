defmodule Mix.Tasks.Gobusgo.Ios.CoreTest do
  # Points the PATH at a directory of the test's own that holds a stand-in for
  # every command the task needs but one, and checks that the task names the
  # one it misses. A run that finds its commands takes Xcode and minutes, so it
  # is made by hand.
  use ExUnit.Case, async: false

  alias Mix.Tasks.Gobusgo.Ios.Core

  @moduletag :tmp_dir

  @commands ["cargo", "xcodebuild"]

  setup do
    path = System.fetch_env!("PATH")
    on_exit(fn -> System.put_env("PATH", path) end)
  end

  for missing <- @commands do
    test "refuses to run without #{missing} on the PATH", %{tmp_dir: tmp_dir} do
      for command <- List.delete(@commands, unquote(missing)) do
        executable = Path.join(tmp_dir, command)
        File.write!(executable, "#!/bin/sh\nexit 1\n")
        File.chmod!(executable, 0o755)
      end

      System.put_env("PATH", tmp_dir)

      assert_raise Mix.Error, "mix gobusgo.ios.core needs #{unquote(missing)} on the PATH", fn ->
        Core.run([])
      end
    end
  end

  test "refuses arguments" do
    assert_raise Mix.Error, "mix gobusgo.ios.core takes no arguments", fn ->
      Core.run(["--release"])
    end
  end
end

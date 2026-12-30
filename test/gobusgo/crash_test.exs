defmodule Gobusgo.CrashTest do
  # Verifies that the error of an abnormal exit names what ended the process
  # and holds none of the values the process was working on.
  use ExUnit.Case, async: true

  alias Gobusgo.Crash

  test "an exception is named, and its message left out" do
    err = Crash.err({RuntimeError.exception("a rider's key"), []})
    assert %{message: "RuntimeError", stack: stack} = err
    refute stack =~ "key"
  end

  test "a frame has its arity in place of its arguments" do
    frames = [{Crash, :read, ["a rider's key"], []}, {fn -> :ok end, ["a rider's key"], []}]
    %{stack: stack} = Crash.err({RuntimeError.exception("raised"), frames})
    assert stack =~ "Gobusgo.Crash.read/1"
    refute stack =~ "key"
  end

  test "a stacktrace keeps its frames, each with its arity" do
    frames = [{Crash, :read, ["a rider's key", 1], [line: 3]}, {Crash, :err, 1, []}]
    assert Crash.arities(frames) == [{Crash, :read, 2, [line: 3]}, {Crash, :err, 1, []}]
  end

  for {reason, message} <- [
        {:killed, ":killed"},
        {{:shutdown, "a rider's key"}, ":shutdown"},
        {"a rider's key", "exit"}
      ] do
    test "the exit #{inspect(reason)} is named #{message}" do
      assert Crash.err(unquote(Macro.escape(reason))) == %{message: unquote(message), stack: nil}
    end
  end
end

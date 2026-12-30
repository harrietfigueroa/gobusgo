defmodule Gobusgo.HighScores.InitialsTest do
  # Checks which initials a list shows: three capital letters that are not on
  # the blocklist, whatever a client sends in their place.
  use ExUnit.Case, async: true

  alias Gobusgo.HighScores.Initials

  @blocked ~w(ASS COK CUM CUN DIK DYK FAG FCK FUC FUK JAP JIZ KKK KYS NGA NGR NIG SHT SLT TIT WOP)

  for initials <- ["AAA", "ZZZ", "ADA", "ASA", "KKL"] do
    test "accepts #{initials}" do
      assert Initials.acceptable?(unquote(initials))
    end
  end

  for initials <- @blocked do
    test "refuses #{initials}" do
      refute Initials.acceptable?(unquote(initials))
    end
  end

  for value <- [
        "",
        "AB",
        "ABCD",
        "abc",
        "ABc",
        "A1C",
        "A C",
        "ABC\n",
        "\nABC",
        "ÀBC",
        "ＡＢＣ",
        <<65, 66, 255>>,
        nil,
        :ABC,
        123,
        ~c"ABC",
        ["ABC"],
        %{}
      ] do
    test "refuses #{inspect(value)}" do
      refute Initials.acceptable?(unquote(Macro.escape(value)))
    end

    test "does not take #{inspect(value)} as three letters" do
      refute Initials.three_letters?(unquote(Macro.escape(value)))
    end
  end

  for initials <- ["AAA", "ZZZ", "KKK"] do
    test "takes #{initials} as three letters, blocked or not" do
      assert Initials.three_letters?(unquote(initials))
    end
  end
end

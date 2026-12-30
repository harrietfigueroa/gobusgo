defmodule Gobusgo.HighScores.Initials do
  @moduledoc """
  The initials a high score is shown under: three letters from A to Z that
  are not on a blocklist, since every visitor sees them. Everything here is
  pure.
  """

  # `\z` and not `$`, which also matches before a newline at the end.
  @pattern ~r/\A[A-Z]{3}\z/

  @blocked ~w(ASS COK CUM CUN DIK DYK FAG FCK FUC FUK JAP JIZ KKK KYS NGA NGR NIG SHT SLT TIT WOP)

  @doc "Whether a list may show `value`, which is any term, as initials."
  @spec acceptable?(term()) :: boolean()
  def acceptable?(value) when is_binary(value) do
    Regex.match?(@pattern, value) and value not in @blocked
  end

  def acceptable?(_value), do: false
end

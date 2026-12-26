defmodule Gobusgo.Credits.PermissionTest do
  # Verifies which states permit a use, and that a state held for every use
  # covers each of them. The states are literals, one per kind of state.
  use ExUnit.Case, async: true

  alias Gobusgo.Credits.Permission

  @date ~D[2026-12-25]

  for {state, permitted} <- [
        {{:allowed_by_terms, "The license allows it."}, true},
        {{:published_openly, "On the open data portal."}, true},
        {{:granted, @date}, true},
        {{:used_while_requested, @date}, true},
        {{:requested, @date}, false},
        {:not_requested, false},
        {{:refused, @date}, false}
      ] do
    test "#{inspect(state)} #{if permitted, do: "permits", else: "does not permit"} the use" do
      assert Permission.permits?(unquote(Macro.escape(state))) == unquote(permitted)
    end
  end

  for {name, state} <- [
        {"an unknown state", :unknown},
        {"terms with no basis", {:allowed_by_terms, nil}},
        {"a use while requested with no date", {:used_while_requested, nil}},
        {"a grant with no date", {:granted, nil}}
      ] do
    test "refuses #{name}" do
      assert_raise FunctionClauseError, fn ->
        Enum.any?([unquote(Macro.escape(state))], &Permission.permits?/1)
      end
    end
  end

  test "every_use/1 holds the state for the pages, the published files, and the interfaces" do
    assert Permission.every_use(:not_requested) == %{
             pages: :not_requested,
             published_files: :not_requested,
             interfaces: :not_requested
           }
  end
end

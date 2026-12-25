defmodule Gobusgo.ApplicationRegionTest do
  # Verifies the region setting of the running application: the region it
  # reads, and the start it refuses with the accepted values named. The
  # cases set the application environment, which every process reads, so
  # they run apart from the concurrent tests and put the setting back.
  use ExUnit.Case, async: false

  alias Gobusgo.Config
  alias Gobusgo.Region

  setup do
    configured = Application.fetch_env(:gobusgo, :region)

    on_exit(fn ->
      case configured do
        {:ok, env} -> Application.put_env(:gobusgo, :region, env)
        :error -> Application.delete_env(:gobusgo, :region)
      end
    end)
  end

  test "reads the region configured for the running application" do
    Application.put_env(:gobusgo, :region, name: "washington_dc")

    assert Config.region() == {:ok, Region.definition(:washington_dc)}
  end

  test "refuses to start with a region no definition holds, naming the accepted values" do
    Application.put_env(:gobusgo, :region, name: "atlantis")

    assert Gobusgo.Application.start(:normal, []) ==
             {:error,
              {:invalid_setting, :region_name, accepted: ["puget_sound", "washington_dc"]}}
  end
end

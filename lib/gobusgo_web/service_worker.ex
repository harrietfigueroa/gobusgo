defmodule GobusgoWeb.ServiceWorker do
  @archive_name "basemaps-assets"
  @basemap_assets_id_length 16
  @release_length 16
  @release_file_name "sw_release.json"

  @moduledoc """
  What the service worker is built with: the release it names its cache
  for, the paths it stores when it installs, and the content identifier of
  the basemap's fonts and sprites, `#{@archive_name}`, which names the cache
  it keeps them in. Everything here is pure; `mix gobusgo.assets.service_worker`
  reads the built files and writes the worker.

  A release is a hash of the files the worker stores when it installs, so a
  build whose stylesheet, scripts, modules, and map library are unchanged
  is the same release, and any other build is another. The games' worker and
  their module are among those files, so a first game can start offline.

  The release file, `#{@release_file_name}` beside the worker, names the
  release the worker was built for, so a page can name the release it
  belongs to.
  """

  alias Gobusgo.Assert
  alias Gobusgo.VendorAssets.Lock
  alias GobusgoWeb.MapLibrary

  @lock_path Path.expand("../../assets/vendor.lock.json", __DIR__)
  @external_resource @lock_path

  @release_pattern ~r/\A[0-9a-f]{#{@release_length}}\z/

  {:ok, lock} = @lock_path |> File.read!() |> Lock.decode()
  {:ok, %{content_sha256: content_sha256}} = Lock.fetch_archive(lock, @archive_name)
  @basemap_assets_id binary_part(content_sha256, 0, @basemap_assets_id_length)

  # The files the root layout loads or names, by their logical names in the
  # digest's cache manifest: the stylesheet, the script, the core's
  # WebAssembly module, which the layout preloads for the script, and the
  # games' worker and WebAssembly module, which it only names.
  @layout_assets [
    "assets/css/app.css",
    "assets/js/app.js",
    "assets/core/gobusgo_core_bg.wasm",
    "assets/js/games_worker.js",
    "assets/games/gobusgo_games_bg.wasm"
  ]

  @typedoc """
  How the built assets are named: `{:digested, latest}` with the cache
  manifest's map from a logical name to its digested name, or `:undigested`
  for a build whose files keep their logical names.
  """
  @type digests :: {:digested, %{String.t() => String.t()}} | :undigested

  @doc """
  Returns the paths the worker stores when it installs: the stylesheet, the
  script, the core module, and the games' worker and module under the names a
  page requests them by, and the map library's module files. A digest that
  leaves out one of the first five raises.
  """
  @spec precache_paths(digests()) :: [String.t(), ...]
  def precache_paths(digests) do
    Enum.map(@layout_assets, &("/" <> asset_name(digests, &1))) ++
      MapLibrary.module_paths(MapLibrary.version())
  end

  defp asset_name(:undigested, logical), do: logical

  defp asset_name({:digested, latest}, logical) when is_map(latest) do
    Assert.condition(
      Map.has_key?(latest, logical),
      "the digest must name #{logical}, got: #{inspect(Map.keys(latest))}"
    )

    Map.fetch!(latest, logical)
  end

  @doc """
  Returns the release of `files`, each `{path, content}`: the first
  #{@release_length} hexadecimal digits of a SHA-256 over every path and
  content, each with its length, so content that moves between files is
  another release.
  """
  @spec release([{String.t(), binary()}, ...]) :: String.t()
  def release([_file | _rest] = files) do
    hash =
      Enum.reduce(files, :crypto.hash_init(:sha256), fn {path, content}, hash ->
        Assert.condition(is_binary(path), "path must be a string, got: #{inspect(path)}")
        Assert.condition(is_binary(content), "content of #{path} must be a binary")
        :crypto.hash_update(hash, length_prefixed(path) <> length_prefixed(content))
      end)

    hash |> :crypto.hash_final() |> Base.encode16(case: :lower) |> binary_part(0, @release_length)
  end

  defp length_prefixed(value), do: <<byte_size(value)::64>> <> value

  @doc "Returns the name of the release file, which the build writes beside the worker."
  @spec release_file_name() :: String.t()
  def release_file_name, do: @release_file_name

  @doc """
  Returns the content of the release file for `release`, #{@release_length}
  lowercase hexadecimal digits; any other release raises.
  """
  @spec release_file(String.t()) :: String.t()
  def release_file(release) do
    Assert.condition(is_binary(release), "release must be a string, got: #{inspect(release)}")

    Assert.condition(
      Regex.match?(@release_pattern, release),
      "release must be #{@release_length} lowercase hexadecimal digits, got: #{inspect(release)}"
    )

    JSON.encode!(%{"release" => release})
  end

  @doc """
  Returns the release a release file's `content` names, or `{:error,
  :malformed}` for content that names none.
  """
  @spec release_of_file(String.t()) :: {:ok, String.t()} | {:error, :malformed}
  def release_of_file(content) when is_binary(content) do
    case JSON.decode(content) do
      {:ok, %{"release" => release}} when is_binary(release) -> release_matched(release)
      _other -> {:error, :malformed}
    end
  end

  defp release_matched(release) do
    case Regex.match?(@release_pattern, release) do
      true -> {:ok, release}
      false -> {:error, :malformed}
    end
  end

  @doc "Returns the content identifier of the basemap's fonts and sprites the lock file pins."
  @spec basemap_assets_id() :: String.t()
  def basemap_assets_id, do: @basemap_assets_id

  @doc "Returns the object the worker is built with, under the names its source reads."
  @spec build(%{release: String.t(), precache_paths: [String.t(), ...]}) :: %{
          String.t() => term()
        }
  def build(%{release: release, precache_paths: [_path | _rest] = precache_paths})
      when is_binary(release) do
    %{
      "release" => release,
      "precachePaths" => precache_paths,
      "basemapAssetsId" => @basemap_assets_id
    }
  end
end

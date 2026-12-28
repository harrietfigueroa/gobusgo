defmodule Gobusgo.ConfigFilesTest do
  # Verifies what the configuration files produce, by evaluating each file
  # with Config.Reader and inspecting the result, and that the stores two
  # regions resolve to keep apart what each stores, though Washington DC's
  # lies inside Puget Sound's. The data directory, the region, and the key
  # prefix come from environment variables, which are global state, so the
  # cases run one at a time and the variables are restored after each.
  use ExUnit.Case, async: false

  alias Gobusgo.Cleanup
  alias Gobusgo.RetentionPolicy
  alias Gobusgo.Test.FakeS3
  alias Gobusgo.Test.TileArchive
  alias GobusgoWeb.RouteStopTiles

  @config_path Path.expand("../../config/config.exs", __DIR__)
  @runtime_path Path.expand("../../config/runtime.exs", __DIR__)
  @data_dir_variable "GOBUSGO_DATA_DIR"
  @region_variable "GOBUSGO_REGION"
  @s3_prefix_variable "GOBUSGO_S3_PREFIX"
  @variables [@data_dir_variable, @region_variable, @s3_prefix_variable]
  @data_dir_default Path.expand("data")
  @data_dir "/var/lib/gobusgo"

  # The directory each published kind is served from, below the store.
  @served_dir_names [
    addresses: "addresses",
    basemap: "basemap",
    intersections: "intersections",
    places: "places",
    routing: "routing",
    shared_vehicle_tiles: "shared-vehicles",
    tiles: "tiles"
  ]

  @tile_archive_destination RouteStopTiles.destination(%{
                              built_at: ~U[2026-12-19 01:00:00Z],
                              content_sha256: :crypto.hash(:sha256, "features")
                            })

  setup do
    values = Map.new(@variables, &{&1, System.get_env(&1)})

    on_exit(fn ->
      for {variable, value} <- values, do: put_variable(variable, value)
    end)
  end

  describe "config/runtime.exs base directory" do
    for {title, value, base_dir} <- [
          {"defaults to data under the working directory when unset", nil, @data_dir_default},
          {"defaults to data under the working directory when blank", "  ", @data_dir_default},
          {"is the configured absolute directory", "/var/lib/gobusgo", "/var/lib/gobusgo"},
          {"is a configured relative directory made absolute", "tmp/store",
           Path.expand("tmp/store")}
        ] do
      test title do
        put_variable(@data_dir_variable, unquote(value))
        put_variable(@region_variable, nil)

        gobusgo = read(@runtime_path, :test)

        assert gobusgo[Gobusgo.Writer.LocalFile] == [base_dir: unquote(base_dir)]
        assert gobusgo[Gobusgo.Reader.LocalFile] == [base_dir: unquote(base_dir)]
      end
    end
  end

  describe "config/runtime.exs store of each region" do
    for {title, region, store_dir} <- [
          {"is the data directory when the region is unset", nil, @data_dir},
          {"is the data directory when the region is blank", "  ", @data_dir},
          {"is the data directory for Puget Sound", "puget_sound", @data_dir},
          {"is the washington_dc directory of the data directory for Washington DC",
           "washington_dc", Path.join(@data_dir, "washington_dc")}
        ] do
      test "#{title}: the local backends' base directory and every served directory" do
        put_variable(@data_dir_variable, @data_dir)
        put_variable(@region_variable, unquote(region))

        gobusgo = read(@runtime_path, :test)
        store_dir = unquote(store_dir)

        for backend <- [
              Gobusgo.Writer.LocalFile,
              Gobusgo.Reader.LocalFile,
              Gobusgo.Deleter.LocalFile
            ] do
          assert gobusgo[backend] == [base_dir: store_dir]
        end

        for {key, name} <- @served_dir_names do
          assert gobusgo[key] == [dir: Path.join(store_dir, name)]
        end
      end
    end

    for {region, configured, prefix} <- [
          {nil, nil, ""},
          {nil, "production/", "production/"},
          {"  ", nil, ""},
          {"  ", "production/", "production/"},
          {"puget_sound", nil, ""},
          {"puget_sound", "production/", "production/"},
          {"washington_dc", nil, "washington_dc/"},
          {"washington_dc", "production/", "production/washington_dc/"}
        ] do
      test "keys the bucket under #{inspect(prefix)} for region #{inspect(region)} and prefix #{inspect(configured)}" do
        put_variable(@region_variable, unquote(region))
        put_variable(@s3_prefix_variable, unquote(configured))

        assert read(@runtime_path, :test)[Gobusgo.S3][:prefix] == unquote(prefix)
      end
    end

    for region <- ["puget_sound", "washington_dc"] do
      test "leaves a key prefix the storage settings refuse as it is for #{region}" do
        put_variable(@region_variable, unquote(region))
        put_variable(@s3_prefix_variable, "production")

        prefix = read(@runtime_path, :test)[Gobusgo.S3][:prefix]

        assert prefix == "production"
        assert Gobusgo.S3.Key.prefix?(prefix) == false
      end
    end
  end

  describe "a Washington DC instance on a store a Puget Sound run used" do
    @describetag :tmp_dir

    test "discovers no tile archive Puget Sound stored in the same data directory",
         %{tmp_dir: tmp_dir} do
      put_variable(@data_dir_variable, tmp_dir)
      put_variable(@region_variable, "puget_sound")
      puget_sound = read(@runtime_path, :test)
      put_variable(@region_variable, "washington_dc")
      washington_dc = read(@runtime_path, :test)

      :ok =
        Gobusgo.Writer.write(
          %{destination: @tile_archive_destination, content: TileArchive.bytes(%{})},
          backend: Gobusgo.Writer.LocalFile,
          base_dir: puget_sound[Gobusgo.Writer.LocalFile][:base_dir]
        )

      read_options = [
        backend: Gobusgo.Reader.LocalFile,
        base_dir: washington_dc[Gobusgo.Reader.LocalFile][:base_dir]
      ]

      server =
        start_supervised!(
          {RouteStopTiles,
           name: :washington_dc_tiles, provider_ids: ["onebusaway"], read_options: read_options}
        )

      assert RouteStopTiles.current_destination(server) == nil
    end

    test "discovers no tile archive Puget Sound stored under the same key prefix" do
      put_variable(@s3_prefix_variable, "production/")
      put_variable(@region_variable, "puget_sound")
      puget_sound = read(@runtime_path, :test)
      put_variable(@region_variable, "washington_dc")
      washington_dc = read(@runtime_path, :test)

      bucket = FakeS3.start()
      key = puget_sound[Gobusgo.S3][:prefix] <> @tile_archive_destination
      FakeS3.put(bucket, key, TileArchive.bytes(%{}))

      read_options =
        [backend: Gobusgo.Reader.S3] ++ FakeS3.options(bucket, washington_dc[Gobusgo.S3][:prefix])

      server =
        start_supervised!(
          {RouteStopTiles,
           name: :washington_dc_tiles, provider_ids: ["onebusaway"], read_options: read_options}
        )

      assert RouteStopTiles.current_destination(server) == nil
    end

    test "finds the tile archive a Puget Sound instance stored, as the control" do
      put_variable(@s3_prefix_variable, "production/")
      put_variable(@region_variable, "puget_sound")
      puget_sound = read(@runtime_path, :test)

      bucket = FakeS3.start()
      key = puget_sound[Gobusgo.S3][:prefix] <> @tile_archive_destination
      FakeS3.put(bucket, key, TileArchive.bytes(%{}))

      read_options =
        [backend: Gobusgo.Reader.S3] ++ FakeS3.options(bucket, puget_sound[Gobusgo.S3][:prefix])

      server =
        start_supervised!(
          {RouteStopTiles,
           name: :puget_sound_tiles, provider_ids: ["onebusaway"], read_options: read_options}
        )

      assert RouteStopTiles.current_destination(server) == @tile_archive_destination
    end
  end

  describe "a Puget Sound instance on a store Washington DC's lies inside" do
    @describetag :tmp_dir

    setup do
      put_variable(@s3_prefix_variable, "production/")
    end

    test "discovers no tile archive Washington DC stored in the same data directory",
         %{tmp_dir: tmp_dir} do
      stores = stores(tmp_dir)
      store_locally(stores.washington_dc, @tile_archive_destination, TileArchive.bytes(%{}))

      server =
        start_supervised!(
          {RouteStopTiles,
           name: :puget_sound_tiles,
           provider_ids: ["onebusaway"],
           read_options: local_options(stores.puget_sound, Gobusgo.Reader)}
        )

      assert RouteStopTiles.current_destination(server) == nil
    end

    test "discovers no tile archive Washington DC stored under the same key prefix",
         %{tmp_dir: tmp_dir} do
      stores = stores(tmp_dir)
      bucket = FakeS3.start()

      key = stores.washington_dc[Gobusgo.S3][:prefix] <> @tile_archive_destination
      FakeS3.put(bucket, key, TileArchive.bytes(%{}))

      read_options =
        [backend: Gobusgo.Reader.S3] ++
          FakeS3.options(bucket, stores.puget_sound[Gobusgo.S3][:prefix])

      server =
        start_supervised!(
          {RouteStopTiles,
           name: :puget_sound_tiles, provider_ids: ["onebusaway"], read_options: read_options}
        )

      assert RouteStopTiles.current_destination(server) == nil
    end

    @tag :capture_log
    test "deletes its own expired content and none of Washington DC's", %{tmp_dir: tmp_dir} do
      stores = stores(tmp_dir)

      destinations =
        for rule <- RetentionPolicy.rules(), do: rule.prefix <> "/dt=2020-01-01/a.json"

      for store <- [stores.puget_sound, stores.washington_dc], destination <- destinations do
        store_locally(store, destination, "content")
      end

      {:ok, _summary} =
        Cleanup.run(RetentionPolicy.rules(),
          read_options: local_options(stores.puget_sound, Gobusgo.Reader),
          delete_options: local_options(stores.puget_sound, Gobusgo.Deleter)
        )

      assert Enum.filter(destinations, &stored?(stores.puget_sound, &1)) == []
      assert Enum.reject(destinations, &stored?(stores.washington_dc, &1)) == []
    end
  end

  describe "config/config.exs endpoint" do
    test "serves HTTP and reads the digested asset names in production" do
      endpoint = read(@config_path, :prod)[GobusgoWeb.Endpoint]

      assert endpoint[:server] == true
      assert endpoint[:cache_static_manifest] == "priv/static/cache_manifest.json"
    end

    for env <- [:dev, :test] do
      test "leaves serving to the command that starts the application in #{env}" do
        endpoint = read(@config_path, unquote(env))[GobusgoWeb.Endpoint]

        assert Keyword.has_key?(endpoint, :server) == false
        assert Keyword.has_key?(endpoint, :cache_static_manifest) == false
      end
    end
  end

  describe "config/config.exs logger" do
    test "logs from info upward in production" do
      assert get_in(read_all(@config_path, :prod), [:logger, :level]) == :info
    end

    for env <- [:dev, :test] do
      test "sets no level in #{env}" do
        assert get_in(read_all(@config_path, unquote(env)), [:logger, :level]) == nil
      end
    end
  end

  # The settings of an instance of each region over one data directory and
  # the key prefix already set.
  defp stores(data_dir) do
    put_variable(@data_dir_variable, data_dir)

    Map.new([:puget_sound, :washington_dc], fn region ->
      put_variable(@region_variable, Atom.to_string(region))
      {region, read(@runtime_path, :test)}
    end)
  end

  defp local_options(store, contract) do
    backend = Module.concat(contract, LocalFile)
    [backend: backend, base_dir: store[backend][:base_dir]]
  end

  defp store_locally(store, destination, content) do
    :ok =
      Gobusgo.Writer.write(
        %{destination: destination, content: content},
        local_options(store, Gobusgo.Writer)
      )
  end

  defp stored?(store, destination) do
    File.exists?(Path.join(store[Gobusgo.Writer.LocalFile][:base_dir], destination))
  end

  defp read(path, env), do: path |> read_all(env) |> Keyword.fetch!(:gobusgo)

  defp put_variable(variable, nil), do: System.delete_env(variable)
  defp put_variable(variable, value), do: System.put_env(variable, value)

  defp read_all(path, env), do: Config.Reader.read!(path, env: env, target: :host)
end

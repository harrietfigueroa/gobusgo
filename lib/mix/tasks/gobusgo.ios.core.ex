defmodule Mix.Tasks.Gobusgo.Ios.Core do
  @xcframework_path "ios/GobusgoCore/GobusgoCoreFFI.xcframework"
  @generated_dir "ios/GobusgoCore/Generated"
  @deployment_target "17.0"
  @command_deadline_ms 1_000 * 60 * 10

  @shortdoc "Builds the core's XCFramework and Swift bindings for the iOS app"

  @moduledoc """
  Builds the uniffi binding of the core under `core/` for iOS
  #{@deployment_target} and later, and writes what a Swift package in
  `ios/GobusgoCore/` takes.

      mix gobusgo.ios.core

    * `#{@xcframework_path}`: the static library for an iPhone and for the
      simulator on an Apple silicon Mac, each with the C header and the
      module map of the module `gobusgo_core_ffiFFI`
    * `#{@generated_dir}/`: the Swift source uniffi generates, which imports
      that module

  The task deletes both before it builds, and nothing else beside them. It
  runs on a Mac with Xcode, and needs `cargo` and `xcodebuild` on the `PATH`;
  rustup installs the toolchain and the targets `core/rust-toolchain.toml`
  pins. Each command has #{div(@command_deadline_ms, 60_000)} minutes. The
  task takes no arguments, does not start the application, and exits with a
  failure when a command is missing, fails, or passes its deadline.
  """

  use Mix.Task

  alias Gobusgo.Command

  @workspace_dir "core"
  @device_target "aarch64-apple-ios"
  @simulator_target "aarch64-apple-ios-sim"
  @library_name "libgobusgo_core_ffi.a"
  @headers_dir "_build/ios/headers"
  @env_path "/usr/bin/env"

  @impl Mix.Task
  def run([]) do
    cargo = find_command("cargo")
    xcodebuild = find_command("xcodebuild")

    File.rm_rf!(@xcframework_path)
    File.rm_rf!(@generated_dir)

    build_libraries(cargo)
    generate_bindings(cargo)
    package_libraries(xcodebuild)

    Mix.shell().info("Wrote #{@xcframework_path} and #{@generated_dir}")
  end

  def run(_arguments) do
    Mix.raise("mix gobusgo.ios.core takes no arguments")
  end

  # The build names the binding's package alone, since cargo gives uniffi the
  # `cli` feature for every crate of a build that includes uniffi-bindgen.
  defp build_libraries(cargo) do
    run_command("cargo build", [
      "-C",
      @workspace_dir,
      "IPHONEOS_DEPLOYMENT_TARGET=#{@deployment_target}",
      cargo,
      "build",
      "--quiet",
      "--locked",
      "--release",
      "--package",
      "gobusgo-core-ffi",
      "--target",
      @device_target,
      "--target",
      @simulator_target
    ])
  end

  defp generate_bindings(cargo) do
    generate(cargo, ["--swift-sources"], @generated_dir)

    # The generated Swift imports the module `gobusgo_core_ffiFFI`, and clang
    # finds a module's map in a header directory by the name module.modulemap.
    # https://clang.llvm.org/docs/Modules.html#module-maps — checked 2026-12-25
    generate(
      cargo,
      [
        "--headers",
        "--modulemap",
        "--module-name",
        "gobusgo_core_ffiFFI",
        "--modulemap-filename",
        "module.modulemap"
      ],
      @headers_dir
    )
  end

  # Both libraries hold the same uniffi metadata, so one of them is read.
  defp generate(cargo, options, output_dir) do
    arguments = [
      "-C",
      @workspace_dir,
      cargo,
      "run",
      "--quiet",
      "--locked",
      "--package",
      "uniffi-bindgen",
      "--bin",
      "uniffi-bindgen-swift",
      "--"
    ]

    paths = [library_path(@device_target), Path.expand(output_dir)]
    run_command("uniffi-bindgen-swift", arguments ++ options ++ paths)
  end

  defp package_libraries(xcodebuild) do
    run_command("xcodebuild -create-xcframework", [
      xcodebuild,
      "-create-xcframework",
      "-library",
      library_path(@device_target),
      "-headers",
      @headers_dir,
      "-library",
      library_path(@simulator_target),
      "-headers",
      @headers_dir,
      "-output",
      @xcframework_path
    ])
  end

  defp library_path(target) do
    Path.expand(Path.join([@workspace_dir, "target", target, "release", @library_name]))
  end

  defp find_command(name) do
    case System.find_executable(name) do
      nil -> Mix.raise("mix gobusgo.ios.core needs #{name} on the PATH")
      path -> path
    end
  end

  # `env` gives the command its directory and its variables: cargo reads the
  # pinned toolchain from the directory it runs in.
  defp run_command(name, arguments) do
    Mix.shell().info("Running #{name}")
    request = %{executable: @env_path, arguments: arguments, deadline_ms: @command_deadline_ms}

    case Command.run(request) do
      {:ok, _output} ->
        :ok

      {:error, {:exit_status, status, output}} ->
        Mix.raise("#{name} exited with status #{status}:\n#{output}")

      {:error, :deadline_exceeded} ->
        Mix.raise("#{name} ran past its deadline of #{@command_deadline_ms} ms")

      {:error, :executable_missing} ->
        Mix.raise("mix gobusgo.ios.core needs #{@env_path}")
    end
  end
end

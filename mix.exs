defmodule Gobusgo.MixProject do
  use Mix.Project

  def project do
    [
      app: :gobusgo,
      version: "0.1.0",
      elixir: "~> 1.20",
      elixirc_options: [warnings_as_errors: true],
      elixirc_paths: elixirc_paths(Mix.env()),
      start_permanent: Mix.env() == :prod,
      aliases: aliases(),
      deps: deps(),
      releases: releases()
    ]
  end

  def application do
    [
      extra_applications: [:logger, :crypto, :xmerl],
      mod: {Gobusgo.Application, []}
    ]
  end

  defp elixirc_paths(:test), do: ["lib", "test/support"]
  defp elixirc_paths(_environment), do: ["lib"]

  defp deps do
    [
      {:req, "~> 0.7.4"},
      {:phoenix, "~> 1.8.15"},
      {:phoenix_live_view, "~> 1.2"},
      {:phoenix_html, "~> 4.3"},
      {:bandit, "~> 1.12"},
      {:plug, "~> 1.16"},
      {:nimble_csv, "~> 1.3"},
      {:tz, "~> 0.28.4"},
      {:esbuild, "~> 0.10.0", runtime: Mix.env() == :dev},
      {:tailwind, "~> 0.5.1", runtime: Mix.env() == :dev},
      {:lazy_html, "~> 0.1", only: :test},
      {:phoenix_test, "0.14.0", only: :test, runtime: false},
      {:phoenix_test_playwright, "0.19.0", only: :test, runtime: false},
      {:quokka, "~> 2.13", only: [:dev, :test], runtime: false}
    ]
  end

  defp releases do
    [
      gobusgo: [
        include_executables_for: [:unix],
        include_erts: true,
        strip_beams: true
      ]
    ]
  end

  defp aliases do
    [
      "assets.tools": ["tailwind.install --if-missing", "esbuild.install --if-missing"],
      "assets.setup": ["assets.tools", "compile", "gobusgo.vendor.fetch"],
      "assets.build": [
        "gobusgo.assets.core",
        "tailwind default",
        "esbuild default",
        "esbuild mcp_apps",
        "esbuild games_worker",
        "gobusgo.assets.map_library",
        "gobusgo.assets.service_worker"
      ],
      "assets.deploy": [
        "gobusgo.assets.core",
        "tailwind default --minify",
        "esbuild default --minify --drop:debugger",
        "esbuild mcp_apps --minify --drop:debugger",
        "esbuild games_worker --minify --drop:debugger",
        "gobusgo.assets.map_library",
        "phx.digest",
        "gobusgo.assets.service_worker --digested"
      ]
    ]
  end
end

defmodule Gobusgo.Credits.Permission do
  @uses [:pages, :published_files, :interfaces]

  @moduledoc """
  What a provider's data or code may be used for, and on what ground.
  Everything here is pure.

  The uses are `:pages`, the application's own pages; `:published_files`,
  the files a browser downloads, such as the routing snapshots and the map
  tiles; and `:interfaces`, the MCP endpoint, the REST API, and the public
  manifests.

  Each use has one state:

    * `{:allowed_by_terms, basis}`: the provider's terms or license allow it,
      and `basis` says what they allow and under which limits.
    * `{:published_openly, basis}`: the provider publishes the data openly
      and states no license that grants the use; `basis` says where it is
      published and what the provider does state.
    * `{:granted, date}`: the provider allowed it when asked, on `date`.
    * `{:requested, date}`: the provider was asked on `date` and has not
      answered.
    * `{:used_while_requested, date}`: the provider was asked on `date` and
      has not answered, and the owner of the application uses the data until
      it does. The provider has given no permission.
    * `:not_requested`: no terms allow it and nobody has asked.
    * `{:refused, date}`: the provider refused it on `date`.

  `permits?/1` says which states let the application make the use: every one
  but `{:requested, date}`, `:not_requested`, and `{:refused, date}`.
  """

  @type use_name :: :pages | :published_files | :interfaces

  @type state ::
          {:allowed_by_terms, String.t()}
          | {:published_openly, String.t()}
          | {:granted, Date.t()}
          | {:requested, Date.t()}
          | {:used_while_requested, Date.t()}
          | :not_requested
          | {:refused, Date.t()}

  @typedoc "The state of every use."
  @type permissions :: %{
          pages: state(),
          published_files: state(),
          interfaces: state()
        }

  @doc "Every use a permission is held for."
  @spec uses() :: [use_name(), ...]
  def uses, do: @uses

  @doc "The permissions that hold `state` for every use."
  @spec every_use(state()) :: permissions()
  def every_use(state), do: Map.new(@uses, &{&1, state})

  @doc "Whether the application makes the use `state` is held for."
  @spec permits?(state()) :: boolean()
  def permits?({:allowed_by_terms, basis}) when is_binary(basis), do: true
  def permits?({:published_openly, basis}) when is_binary(basis), do: true
  def permits?({:granted, %Date{}}), do: true
  def permits?({:used_while_requested, %Date{}}), do: true
  def permits?({:requested, %Date{}}), do: false
  def permits?(:not_requested), do: false
  def permits?({:refused, %Date{}}), do: false
end

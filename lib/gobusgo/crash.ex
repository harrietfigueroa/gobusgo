defmodule Gobusgo.Crash do
  @moduledoc """
  What a log line says of a process that ended abnormally. Everything here is
  pure.

  An exception's message and a stack frame's arguments can hold the values
  the process was working on, a credential or a payload among them, so an
  error names the exception and each frame's arity.
  """

  @typedoc "An error as a log line holds it under `err`."
  @type err :: %{message: String.t(), stack: String.t() | nil}

  @doc "The error of a process that exited with `reason`."
  @spec err(term()) :: err()
  def err({exception, stacktrace}) when is_exception(exception) and is_list(stacktrace) do
    %{
      message: inspect(exception.__struct__),
      stack: stacktrace |> arities() |> Exception.format_stacktrace()
    }
  end

  def err({label, _detail}) when is_atom(label), do: %{message: inspect(label), stack: nil}
  def err(label) when is_atom(label), do: %{message: inspect(label), stack: nil}
  def err(_reason), do: %{message: "exit", stack: nil}

  @doc "The frames of `stacktrace`, each with its arity where it holds its arguments."
  @spec arities(Exception.stacktrace()) :: Exception.stacktrace()
  def arities(stacktrace) when is_list(stacktrace), do: Enum.map(stacktrace, &frame_arity/1)

  defp frame_arity({module, function, arguments, location}) when is_list(arguments) do
    {module, function, length(arguments), location}
  end

  defp frame_arity({function, arguments, location}) when is_list(arguments) do
    {function, length(arguments), location}
  end

  defp frame_arity(frame), do: frame
end

defmodule Gobusgo.Test.TileArchive do
  # The byte offsets of a PMTiles archive this module reads and writes.
  # https://github.com/protomaps/PMTiles/blob/main/spec/v3/spec.md — checked 2026-12-25
  @header_bytes 127
  @tile_fields_offset_bytes 56

  # The metadata's description is the text it is given, escaped as JSON, and
  # the tile data the content of the input files, one after the other.
  @stand_in """
  #!/bin/sh
  inputs=""
  for argument in "$@"; do
    case "$argument" in
      --output=*) output="${argument#--output=}" ;;
      --description=*) description="${argument#--description=}" ;;
      --named-layer=*) inputs="$inputs ${argument#--named-layer=*:}" ;;
    esac
  done
  escaped=$(printf '%s' "$description" | sed 's/[\\\\"]/\\\\&/g')
  printf '{"description":"%s"}' "$escaped" | gzip -c > "$output.metadata"
  cat $inputs > "$output.tiles"
  zeros() { head -c "$1" /dev/zero; }
  number() {
    rest=$1
    for _ in 1 2 3 4; do
      printf "\\\\$(printf '%03o' $((rest % 256)))"
      rest=$((rest / 256))
    done
    zeros 4
  }
  metadata_bytes=$(wc -c < "$output.metadata")
  tiles_bytes=$(wc -c < "$output.tiles")
  {
    printf 'PMTiles\\003'
    number 127
    number 0
    number 127
    number "$metadata_bytes"
    number 0
    number 0
    number $((127 + metadata_bytes))
    number "$tiles_bytes"
    zeros 25
    printf '\\002'
    zeros 29
    cat "$output.metadata" "$output.tiles"
  } > "$output"
  """

  @moduledoc """
  Tile archives for the tests of the route and stop tiles: a stand-in for
  tippecanoe, a shell script that writes a PMTiles archive whose metadata
  holds the description it is given and whose tile data is its input files,
  one after the other; and the bytes of an archive with a metadata a test
  chooses.
  """

  @doc "Writes the stand-in for tippecanoe into `directory` and returns its path."
  @spec write_stand_in(String.t()) :: String.t()
  def write_stand_in(directory) do
    executable = Path.join(directory, "tippecanoe")
    File.write!(executable, @stand_in)
    File.chmod!(executable, 0o755)
    executable
  end

  @doc "An archive with `metadata`, as tippecanoe compresses it, and no tile."
  @spec bytes(map()) :: binary()
  def bytes(metadata) when is_map(metadata) do
    stream = metadata |> JSON.encode!() |> :zlib.gzip()

    <<"PMTiles", 3, @header_bytes::64-little, 0::64-little, @header_bytes::64-little,
      byte_size(stream)::64-little, 0::size(57 * 8), 2, 0::size(29 * 8), stream::binary>>
  end

  @doc "The tile data of `archive`, which is the stand-in's input files."
  @spec tile_data(binary()) :: binary()
  def tile_data(archive) when is_binary(archive) do
    <<_fields::binary-size(@tile_fields_offset_bytes), offset::64-little, length::64-little,
      _rest::binary>> = archive

    binary_part(archive, offset, length)
  end
end

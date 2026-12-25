defmodule Gobusgo.Polyline do
  # The precision, the offset, and the chunks are the format's.
  # https://developers.google.com/maps/documentation/utilities/polylinealgorithm — checked 2026-12-25
  @coordinate_precision 100_000
  @character_offset 63
  @character_max 126
  @chunk_bits 5
  @chunk_mask 0x1F
  @chunk_continues 0x20
  # The widest step between two coordinates, from -180 to 180 degrees of
  # longitude, doubled for the sign bit, in the chunks that hold it.
  @step_degrees_max 360
  @coordinate_chunk_count_max (2 * @step_degrees_max * @coordinate_precision)
                              |> Integer.digits(2 ** @chunk_bits)
                              |> length()

  @moduledoc """
  Encodes and decodes the encoded polyline format: each point is the
  difference from the one before, latitude then longitude, at five decimal
  places, written in
  chunks of #{@chunk_bits} bits, lowest first, each chunk but a
  number's last marked as continued and every chunk offset by
  #{@character_offset} into printable ASCII. Everything here is pure.

  A coordinate's number is read up to #{@coordinate_chunk_count_max}
  characters, which hold any step between two coordinates of the Earth, and
  a longer one is refused.
  """

  alias Gobusgo.Assert

  @typedoc "A point as GeoJSON takes it: longitude, then latitude, in degrees."
  @type point :: [float()]

  @typedoc """
    * `:truncated`: the string ends inside a number, or after a latitude
      with no longitude.
    * `:invalid_character`: a character lies outside the format's range.
    * `:number_too_long`: a coordinate's number is longer than
      #{@coordinate_chunk_count_max} characters.
  """
  @type error :: :truncated | :invalid_character | :number_too_long

  @doc """
  Whether `points` decodes, that is, whether `decode/1` returns its points.
  It reads the text once and builds nothing, so it costs a fraction of a
  decoding.
  """
  @spec valid?(String.t()) :: boolean()
  def valid?(points) when is_binary(points), do: whole_points?(points, :latitude, 0)

  # `coordinate` is the one the next character belongs to, and `chunk_count`
  # the characters of it already read, so a text ends well only where a
  # latitude would start. Each step consumes a character.
  defp whole_points?("", coordinate, chunk_count),
    do: coordinate == :latitude and chunk_count == 0

  defp whole_points?(<<character, rest::binary>>, coordinate, chunk_count)
       when character >= @character_offset and character <= @character_max and
              chunk_count < @coordinate_chunk_count_max do
    if character - @character_offset >= @chunk_continues do
      whole_points?(rest, coordinate, chunk_count + 1)
    else
      whole_points?(rest, coordinate_after(coordinate), 0)
    end
  end

  defp whole_points?(_points, _coordinate, _chunk_count), do: false

  defp coordinate_after(:latitude), do: :longitude
  defp coordinate_after(:longitude), do: :latitude

  @doc "Returns the points `points` encodes, in order, longitude first."
  @spec decode(String.t()) :: {:ok, [point()]} | {:error, error()}
  def decode(points) when is_binary(points), do: decode_points(points, {0, 0}, [])

  @doc """
  Returns the encoded text of `points`, in order, longitude first, each
  coordinate rounded to five decimal places. `decode/1` of the result
  returns the rounded points where each coordinate is one of the Earth's.
  """
  @spec encode([point()]) :: String.t()
  def encode(points) when is_list(points) do
    {encoded, _position} = Enum.reduce(points, {[], {0, 0}}, &encode_point/2)
    IO.iodata_to_binary(encoded)
  end

  @doc """
  Returns the encoded text of `integers`, each written in the format's
  number encoding as it is, with no difference taken from the one before.
  """
  @spec encode_integers([integer()]) :: String.t()
  def encode_integers(integers) when is_list(integers) do
    integers
    |> Enum.map(fn integer ->
      Assert.condition(is_integer(integer), "an encoded number must be an integer")
      encode_number(integer)
    end)
    |> IO.iodata_to_binary()
  end

  @doc """
  Returns the integers `encoded` holds, as `encode_integers/1` writes them,
  each of any length.
  """
  @spec decode_integers(String.t()) :: {:ok, [integer()]} | {:error, error()}
  def decode_integers(encoded) when is_binary(encoded), do: decode_integers(encoded, [])

  defp decode_integers("", decoded), do: {:ok, Enum.reverse(decoded)}

  defp decode_integers(encoded, decoded) do
    case decode_number(encoded, byte_size(encoded)) do
      {:ok, integer, rest} -> decode_integers(rest, [integer | decoded])
      {:error, reason} -> {:error, reason}
    end
  end

  defp encode_point([longitude, latitude], {encoded, {latitude_before, longitude_before}}) do
    Assert.condition(is_number(latitude), "latitude must be a number")
    Assert.condition(is_number(longitude), "longitude must be a number")
    latitude_fixed = round(latitude * @coordinate_precision)
    longitude_fixed = round(longitude * @coordinate_precision)
    latitude_step = encode_number(latitude_fixed - latitude_before)
    longitude_step = encode_number(longitude_fixed - longitude_before)
    {[encoded, latitude_step, longitude_step], {latitude_fixed, longitude_fixed}}
  end

  # The sign moves into the lowest bit, and the value is written in chunks,
  # lowest first.
  defp encode_number(value) do
    shifted = Bitwise.bsl(value, 1)

    unsigned =
      case value < 0 do
        true -> Bitwise.bnot(shifted)
        false -> shifted
      end

    encode_chunks(unsigned, [])
  end

  defp encode_chunks(value, chunks) when value >= @chunk_continues do
    chunk = Bitwise.bor(Bitwise.band(value, @chunk_mask), @chunk_continues) + @character_offset
    encode_chunks(Bitwise.bsr(value, @chunk_bits), [chunks, chunk])
  end

  defp encode_chunks(value, chunks), do: [chunks, value + @character_offset]

  # Each step consumes at least two characters, so the recursion ends within
  # half the string's length.
  defp decode_points("", _position, decoded), do: {:ok, Enum.reverse(decoded)}

  defp decode_points(points, {latitude, longitude}, decoded) do
    with {:ok, latitude_step, rest} <- decode_number(points, @coordinate_chunk_count_max),
         {:ok, longitude_step, rest} <- decode_number(rest, @coordinate_chunk_count_max) do
      latitude = latitude + latitude_step
      longitude = longitude + longitude_step
      point = [longitude / @coordinate_precision, latitude / @coordinate_precision]
      Assert.condition(byte_size(rest) < byte_size(points), "a point consumes characters")
      decode_points(rest, {latitude, longitude}, [point | decoded])
    else
      {:error, :empty} -> {:error, :truncated}
      {:error, reason} -> {:error, reason}
    end
  end

  # The number `encoded` starts with, of at most `chunk_count_max` chunks,
  # and the text after it.
  defp decode_number("", _chunk_count_max), do: {:error, :empty}

  defp decode_number(encoded, chunk_count_max),
    do: decode_chunks(encoded, 0, 0, chunk_count_max * @chunk_bits)

  # `shift` is the bits already read into `result`, under `shift_max`.
  defp decode_chunks("", _result, _shift, _shift_max), do: {:error, :truncated}

  defp decode_chunks(_encoded, _result, shift, shift_max) when shift >= shift_max,
    do: {:error, :number_too_long}

  defp decode_chunks(<<character, rest::binary>>, result, shift, shift_max) do
    if character >= @character_offset and character <= @character_max do
      chunk = character - @character_offset
      result = Bitwise.bor(result, Bitwise.bsl(Bitwise.band(chunk, @chunk_mask), shift))

      if chunk >= @chunk_continues do
        decode_chunks(rest, result, shift + @chunk_bits, shift_max)
      else
        {:ok, signed(result), rest}
      end
    else
      {:error, :invalid_character}
    end
  end

  # The lowest bit carries the sign.
  defp signed(value) do
    case Bitwise.band(value, 1) do
      1 -> Bitwise.bnot(Bitwise.bsr(value, 1))
      0 -> Bitwise.bsr(value, 1)
    end
  end
end

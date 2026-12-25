defmodule Gobusgo.PolylineTest do
  # Decodes literal encoded polylines and compares the points with the ones
  # they encode, including the worked example of the format's documentation
  # and strings that end inside a value.
  use ExUnit.Case, async: true

  alias Gobusgo.Polyline

  describe "encode/1" do
    # https://developers.google.com/maps/documentation/utilities/polylinealgorithm — checked 2026-10-14
    test "writes the documentation's example from its points, longitude first" do
      assert Polyline.encode([[-120.2, 38.5], [-120.95, 40.7], [-126.453, 43.252]]) ==
               "_p~iF~ps|U_ulLnnqC_mqNvxq`@"
    end

    test "writes nothing for no point" do
      assert Polyline.encode([]) == ""
    end

    test "writes points that decode to themselves at five decimal places" do
      points = [[-122.33207, 47.60621], [-122.33541, 47.60846], [-122.3, 47.7]]
      assert points |> Polyline.encode() |> Polyline.decode() == {:ok, points}
    end
  end

  describe "decode/1" do
    # https://developers.google.com/maps/documentation/utilities/polylinealgorithm — checked 2026-10-14
    test "returns the points of the documentation's example, longitude first" do
      assert Polyline.decode("_p~iF~ps|U_ulLnnqC_mqNvxq`@") ==
               {:ok, [[-120.2, 38.5], [-120.95, 40.7], [-126.453, 43.252]]}
    end

    test "returns no point for an empty string" do
      assert Polyline.decode("") == {:ok, []}
    end

    for {description, points} <- [
          {"inside a value", "_p~iF~ps|U_ulL"},
          {"between a latitude and its longitude", "_p~iF"},
          {"on a chunk that says another follows", "_p~iF~ps|U_"}
        ] do
      test "returns :truncated for a string that ends #{description}" do
        assert Polyline.decode(unquote(points)) == {:error, :truncated}
      end
    end

    test "returns :invalid_character for a character outside the format" do
      assert Polyline.decode("_p~iF ps|U") == {:error, :invalid_character}
    end

    test "returns the widest step two points can be apart" do
      points = [[-180.0, -90.0], [180.0, 90.0], [-180.0, -90.0]]
      assert points |> Polyline.encode() |> Polyline.decode() == {:ok, points}
    end
  end

  describe "decode/1 and valid?/1 of a number's length" do
    # A step between two coordinates takes at most six characters. A number
    # of 206 is past what a float holds. Each number is written with every
    # bit of its chunks set but the last's, which ends it.
    for {coordinate, before, rest} <- [{"latitude", "", "?"}, {"longitude", "?", ""}],
        count <- [5, 6] do
      test "accept a #{coordinate} of #{count} characters" do
        text = unquote(before) <> number(unquote(count)) <> unquote(rest)

        assert {:ok, [_point]} = Polyline.decode(text)
        assert Polyline.valid?(text)
      end
    end

    for {coordinate, before, rest} <- [{"latitude", "", "?"}, {"longitude", "?", ""}],
        count <- [7, 206, 1_000] do
      test "refuse a #{coordinate} of #{count} characters" do
        text = unquote(before) <> number(unquote(count)) <> unquote(rest)

        assert Polyline.decode(text) == {:error, :number_too_long}
        refute Polyline.valid?(text)
      end
    end

    defp number(character_count), do: String.duplicate("~", character_count - 1) <> "@"
  end

  describe "valid?/1" do
    test "says whether decode/1 returns points, for every text of up to six of four characters" do
      # A chunk that ends a number, one that says another follows, the
      # highest of the format, and a character outside it.
      characters = ["?", "_", "~", " "]

      texts =
        Enum.reduce(1..6, [""], fn _length, texts ->
          ["" | for(text <- texts, character <- characters, do: text <> character)]
        end)

      for text <- texts do
        decodes? = match?({:ok, _points}, Polyline.decode(text))
        assert {text, Polyline.valid?(text)} == {text, decodes?}
      end
    end
  end

  describe "encode_integers/1 and decode_integers/1" do
    # The documentation's first point, 38.5 and -120.2, is the integers
    # 3,850,000 and -12,020,000 at five decimal places.
    test "write integers as the documentation writes a point's numbers" do
      assert Polyline.encode_integers([3_850_000, -12_020_000]) == "_p~iF~ps|U"
    end

    test "read back the integers they wrote" do
      integers = [0, 1, -1, 31, 32, -32, 86_400, 2_147_483_647, -2_147_483_648]

      assert integers |> Polyline.encode_integers() |> Polyline.decode_integers() ==
               {:ok, integers}
    end

    test "read back integers longer than a coordinate's step" do
      integers = [4_294_967_295, -4_294_967_295, 2 ** 64]

      assert integers |> Polyline.encode_integers() |> Polyline.decode_integers() ==
               {:ok, integers}
    end

    test "read no integer from an empty string" do
      assert Polyline.decode_integers("") == {:ok, []}
    end

    test "return :truncated for a string that ends inside a number" do
      assert Polyline.decode_integers("_p~i") == {:error, :truncated}
    end

    test "return :invalid_character for a character outside the format" do
      assert Polyline.decode_integers("_p~iF ") == {:error, :invalid_character}
    end
  end
end

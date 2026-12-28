defmodule Gobusgo.Gtfs.FeedOutcomeTest do
  # Verifies the names a log gives the reasons of the area, over a table with
  # every reason its types list and each shape one is wrapped in, and that a
  # name never holds a text a feed or a server wrote.
  use ExUnit.Case, async: true

  import ExUnit.CaptureLog

  alias Gobusgo.Destination
  alias Gobusgo.Gtfs.FeedOutcome

  @names [
    # An archive and its files.
    :not_an_archive,
    :unsupported_archive,
    :corrupt_directory,
    :unsafe_member_name,
    :repeated_member_name,
    :archive_too_large,
    # A file and its rows.
    :empty_file,
    :line_too_long,
    :invalid_utf8,
    :malformed_quotes,
    :no_calendar,
    :missing_service_id,
    :end_before_start,
    :unknown_exception_type,
    :conflicting_service,
    :conflicting_exceptions,
    :unknown_service,
    :unknown_time_zone,
    :several_agencies,
    :repeated_route,
    :unknown_agency,
    :missing_route_name,
    :unknown_route,
    :invalid_direction,
    :repeated_trip,
    :unsupported_frequencies,
    :unknown_trip,
    :too_many_stops_in_feed,
    :repeated_stop_sequence,
    :time_runs_backwards,
    :missing_end_time,
    :too_many_stops,
    :too_few_stops,
    :repeated_stop,
    :not_a_stop,
    :unknown_station,
    :parent_not_station,
    :unknown_stop,
    :no_position,
    :repeated_point_sequence,
    :unknown_shape,
    :too_many_lines,
    # A request.
    :unexpected_not_modified,
    :too_many_redirects,
    :body_too_large,
    # A process, and a check without the time for one.
    :deadline_exceeded,
    :killed,
    :no_time_left,
    # The store and the publisher.
    :already_exists,
    :permission_denied,
    :storage_full,
    :read_only,
    :io_failure,
    :destination_conflict,
    :content_too_large,
    :not_found,
    :content_corrupt,
    :discovery_too_large,
    :invalid_cursor,
    :invalid_sidecar,
    :content_mismatch,
    :invalid_request_note,
    :timeout,
    :unavailable,
    :unknown_topic,
    :record_too_large
  ]

  @text "SECRET"

  @details [
    {{:too_many_members, 65}, "too_many_members:65"},
    {{:encrypted_member, @text}, "encrypted_member"},
    {{:unsupported_member, @text}, "unsupported_member"},
    {{:member_too_large, @text}, "member_too_large"},
    {{:corrupt_member, @text}, "corrupt_member"},
    {{:understated_member, @text}, "understated_member"},
    {{:unreadable_archive, :eio}, "unreadable_archive:eio"},
    {{:unwritable_file, :enospc}, "unwritable_file:enospc"},
    {{:directory_unavailable, :eacces}, "directory_unavailable:eacces"},
    {{:missing_columns, [@text]}, "missing_columns"},
    {{:repeated_columns, [@text]}, "repeated_columns"},
    {{:field_count, 5, 4}, "field_count:5:4"},
    {{:missing_file, @text}, "missing_file"},
    {{:no_row, @text}, "no_row"},
    {{:missing_value, @text}, "missing_value"},
    {{:invalid_number, @text}, "invalid_number"},
    {{:invalid_time, @text}, "invalid_time"},
    {{:invalid_type, @text}, "invalid_type"},
    {{:invalid_day, @text}, "invalid_day"},
    {{:invalid_date, @text}, "invalid_date"},
    {{:invalid_coordinate, @text}, "invalid_coordinate"},
    {{:unfilterable_identifier, @text}, "unfilterable_identifier"},
    {{:other_service_day_start, ~D[2026-12-28]}, "other_service_day_start"},
    {{:crashed, %{message: @text, stack: nil}}, "crashed"},
    {{:write, {:invalid_destination, :too_long}}, "write:invalid_destination:too_long"},
    {{:fetch, :deadline_exceeded}, "fetch:deadline_exceeded"},
    {{:fetch, {:http_status, 503}}, "fetch:http_status:503"},
    {{:fetch, {:refused_redirect, :address}}, "fetch:refused_redirect:address"},
    {{:fetch, {:refused_redirect, :scheme}}, "fetch:refused_redirect:scheme"},
    {{:fetch, {:refused_redirect, :host}}, "fetch:refused_redirect:host"},
    {{:fetch, {:not_an_archive, :corrupt_directory}}, "fetch:not_an_archive:corrupt_directory"},
    {{:fetch, {:transport, :nxdomain}}, "fetch:transport:nxdomain"},
    {{:fetch, {:transport, {:bad_alpn_protocol, @text}}}, "fetch:transport:bad_alpn_protocol"},
    {{:fetch, {:transport, {:tls_alert, {:unknown_ca, ~c"SECRET"}}}},
     "fetch:transport:tls_alert:unknown_ca"},
    {{:fetch, {:protocol, :invalid_status_line}}, "fetch:protocol:invalid_status_line"},
    {{:fetch, {:protocol, {:unexpected_data, @text}}}, "fetch:protocol:unexpected_data"},
    {{:fetch, {:protocol, {:invalid_header_value, @text, @text}}},
     "fetch:protocol:invalid_header_value"},
    {{:fetch, {:protocol, {:max_header_list_size_exceeded, 9, 8}}},
     "fetch:protocol:max_header_list_size_exceeded:9:8"},
    {%{file: "stops.txt", line: 2, reason: {:field_count, 5, 4}}, "field_count:5:4"},
    {%{destination: @text, reason: {:invalid_destination, :empty}}, "invalid_destination:empty"}
  ]

  @destinations for reason <- [:redirected | Destination.reasons()],
                    do: {{:invalid_destination, reason}, "invalid_destination:#{reason}"}

  describe "the cause of" do
    for {reason, expected} <-
          Enum.map(@names, &{&1, Atom.to_string(&1)}) ++ @details ++ @destinations do
      test "#{inspect(reason)} is #{expected}" do
        assert FeedOutcome.cause(unquote(Macro.escape(reason))) == unquote(expected)
      end
    end

    test "no reason is none" do
      assert FeedOutcome.cause(nil) == nil
    end

    for reason <- [@text, [@text], {@text, @text}, {}, %{text: @text}, 1.5] do
      test "#{inspect(reason)}, which names nothing, says so" do
        assert FeedOutcome.cause(unquote(Macro.escape(reason))) == "unnamed"
      end
    end
  end

  test "the log names why neither copy could be stored again alike" do
    report = %{
      asked: :unchanged,
      results: [%{processing: :already_published}],
      processed_count: 0,
      faults: [],
      carry: {:invalid_destination, :redirected},
      older_carry: {:invalid_destination, :redirected}
    }

    check = %{step: :ask, report: report, agency_id: "art", elapsed_ms: 1}
    line = capture_log([metadata: [:carry, :older_carry]], fn -> FeedOutcome.log(check) end)

    assert line =~ " carry=invalid_destination:redirected"
    assert line =~ "older_carry=invalid_destination:redirected"
  end
end

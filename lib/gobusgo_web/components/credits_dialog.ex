defmodule GobusgoWeb.CreditsDialog do
  @moduledoc """
  The credits popup of a map page, "Credits and licenses": the providers the
  region serves and the agencies whose data they serve, the software a page
  ships, and the algorithms it follows, as names under headings, from
  `GobusgoWeb.CreditedProviders`. A name is the summary of a disclosure that
  holds the details.

  It is a native `<dialog>` the browser opens as a modal, from the button
  `opener/1` renders and its `CreditsDialog` hook, so Escape closes it and
  the focus stays inside it. Its close button submits a form of the method
  `dialog`, which closes it with no script. The disclosures share one
  `name`, so at most one is open. Whether the popup and each disclosure is
  open is the browser's, and a patch leaves it. An entry is keyed by its
  identifier, so a patch that adds one keeps the elements of the others, and
  with them the focus. The popup sends the server no event.
  """

  use Phoenix.Component

  alias Gobusgo.Region
  alias GobusgoWeb.AppInfo
  alias GobusgoWeb.CreditedProviders
  alias Phoenix.LiveView.JS

  @dialog_id "credits-dialog"
  @title "Credits and licenses"

  @doc "The button that opens the popup, which must be on the same page."
  def opener(assigns) do
    assigns = assign(assigns, dialog_id: @dialog_id, title: @title)

    ~H"""
    <button
      id="credits-dialog-opener"
      type="button"
      class="surface credits-dialog-opener"
      phx-hook="CreditsDialog"
      aria-haspopup="dialog"
      aria-controls={@dialog_id}
    >
      {@title}
    </button>
    """
  end

  @doc """
  The popup, closed. `agencies` are the agencies a provider of several
  agencies' data is credited with, in the order its credit names them, each
  as `t:GobusgoWeb.CreditedProviders.agency/0` holds it. Each has an entry of
  its own.
  """
  attr :agencies, :list, required: true
  attr :region, Region, required: true

  def dialog(assigns) do
    assigns =
      assign(assigns,
        dialog_id: @dialog_id,
        title: @title,
        groups: CreditedProviders.groups(assigns.region, assigns.agencies)
      )

    ~H"""
    <dialog
      id={@dialog_id}
      class="credits-dialog"
      aria-labelledby="credits-dialog-title"
      phx-mounted={JS.ignore_attributes("open")}
    >
      <div class="credits-dialog-header">
        <h2 id="credits-dialog-title" class="text-base font-semibold">{@title}</h2>
        <form method="dialog">
          <button type="submit" class="close-button" aria-label="Close"></button>
        </form>
      </div>
      <div class="credits-dialog-body">
        <section
          :for={group <- @groups}
          id={"credits-#{group.kind}"}
          aria-labelledby={"credits-#{group.kind}-title"}
        >
          <h3 id={"credits-#{group.kind}-title"} class="message-headline">{group.title}</h3>
          <.provider
            :for={provider <- group.providers}
            :key={provider.id}
            provider={provider}
          />
        </section>
      </div>
    </dialog>
    """
  end

  attr :provider, :map, required: true

  defp provider(assigns) do
    ~H"""
    <details
      id={"credits-provider-#{@provider.id}"}
      name="credits-provider"
      class="credits-provider"
      phx-mounted={JS.ignore_attributes("open")}
    >
      <summary class="inline-target">{@provider.name}</summary>
      <div class="credits-provider-details">
        <p :if={@provider.used_for}>{@provider.used_for}</p>
        <p :if={@provider.credit}>
          <.outside_link name={@provider.credit.text} url={@provider.credit.url} />
        </p>
        <p :if={@provider.statement}>{@provider.statement}</p>
        <.openstreetmap_files :if={@provider.id == "openstreetmap"} />
        <p :for={disclaimer <- @provider.disclaimers}>
          <span class="font-semibold">{disclaimer.title}.</span> {disclaimer.text}
        </p>
        <.links provider={@provider} />
      </div>
    </details>
    """
  end

  # The files made from OpenStreetMap's data, which are offered under its
  # license.
  defp openstreetmap_files(assigns) do
    assigns =
      assign(assigns,
        intersection_source: AppInfo.intersection_source(),
        places_license: AppInfo.places_license()
      )

    ~H"""
    <p id="credits-intersection-source">
      Street intersections are © {@intersection_source.credit}, under the {@intersection_source.license.name}. {@intersection_source.summary} The files are at {@intersection_source.path}.
    </p>
    <div>
      <p>The places file is offered under:</p>
      <p id="credits-places-license">{@places_license.name}: {@places_license.license}</p>
      <ul id="credits-places-license-links" class="list-disc pl-5">
        <li :for={link <- @places_license.links}>
          <.outside_link name={link.text} url={link.url} />
        </li>
      </ul>
    </div>
    """
  end

  attr :provider, :map, required: true

  defp links(assigns) do
    ~H"""
    <dl class="credits-provider-links">
      <div :if={@provider.works != []}>
        <dt>Described in</dt>
        <dd :for={work <- @provider.works}>
          {work.authors}, <a href={work.url} class="underline" rel="noopener" phx-no-format>{work.title}</a>, {work.published_in}
        </dd>
      </div>
      <div :if={@provider.site}>
        <dt>Website</dt>
        <dd><.outside_link name={@provider.site.name} url={@provider.site.url} /></dd>
      </div>
      <div :if={@provider.usage_agreement}>
        <dt>Usage agreement</dt>
        <dd>
          <.outside_link name={@provider.usage_agreement.name} url={@provider.usage_agreement.url} />
        </dd>
      </div>
      <div :if={@provider.licenses != [] or @provider.license_note != nil}>
        <dt>License</dt>
        <dd :for={license <- @provider.licenses}>
          <.outside_link name={license.name} url={license.url} />{covers_text(license)}
        </dd>
        <dd :if={@provider.license_note}>{@provider.license_note}</dd>
      </div>
    </dl>
    """
  end

  defp covers_text(%{covers: nil}), do: ""
  defp covers_text(%{covers: covers}), do: " for #{covers}"

  attr :name, :string, required: true
  attr :url, :string, required: true

  # A link that stands on a line of its own, a target of a finger's size.
  defp outside_link(assigns) do
    ~H"""
    <a href={@url} class="inline-target underline" rel="noopener" phx-no-format>{@name}</a>
    """
  end
end

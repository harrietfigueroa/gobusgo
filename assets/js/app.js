import "phoenix_html"
import {Socket} from "phoenix"
import {LiveSocket} from "phoenix_live_view"
import {Basemap} from "./basemap"
import {ColorTheme, followSystemTheme} from "./color_theme"
import {ConnectionSignal} from "./connection_signal.js"
import {ConnectionState, watchConnection} from "./connection_state.js"
import {coreVersion} from "./core.js"
import {CreditsDialog, keepCreditsFocus, returnCreditsFocus} from "./credits_dialog"
import {FavoriteStop} from "./favorite_stop"
import {FilterBar} from "./filter_bar"
import {FollowLocation} from "./follow_location"
import {GameWindow} from "./game_window"
import {GamesPrompt} from "./games_prompt"
import {InstallApp} from "./install_app"
import {MapDescription} from "./map_description"
import {MapItemList} from "./map_item_list"
import {watchMapTaps} from "./map_taps"
import {RouteLines} from "./route_lines"
import {RouteStopTiles} from "./route_stop_tiles"
import {handOffOfflineHost, startOfflineHost} from "./offline_boot"
import {OfflineUse} from "./offline_use"
import {PanelSheet} from "./panel_sheet"
import {registerServiceWorker} from "./release_update"
import {LocalTime} from "./service_alerts"
import {SharedVehicles, SharedVehicleToggle} from "./shared_vehicles"
import {ShowDirection} from "./show_direction"
import {StopMarkers} from "./stop_markers"
import {TripPlanner} from "./trip_planner"
import {VehicleFilter} from "./vehicle_filter"
import {VehicleMarkers} from "./vehicle_markers"

const csrfToken = document.querySelector("meta[name='csrf-token']").getAttribute("content")
// What the browser tells the usage recorder about itself. The referrer is
// reduced to its host here, so its path and query never leave the browser.
function client() {
  let referrerHost = null

  try {
    referrerHost = new URL(document.referrer).hostname
  } catch {
    // An empty referrer is no URL, and a visit with none sends no host.
  }

  return {
    viewport_width: window.innerWidth,
    language: navigator.language,
    referrer_host: referrerHost
  }
}

const hooks = {
  Basemap,
  ColorTheme,
  ConnectionSignal,
  ConnectionState,
  CreditsDialog,
  FavoriteStop,
  FilterBar,
  FollowLocation,
  GameWindow,
  GamesPrompt,
  InstallApp,
  LocalTime,
  MapDescription,
  MapItemList,
  OfflineUse,
  PanelSheet,
  RouteLines,
  RouteStopTiles,
  SharedVehicles,
  SharedVehicleToggle,
  ShowDirection,
  StopMarkers,
  TripPlanner,
  VehicleFilter,
  VehicleMarkers
}

// A patch's start hands a page the offline host mounted over to LiveView
// before LiveView mounts its own hooks.
function patchStarts() {
  handOffOfflineHost()
  keepCreditsFocus()
}

// The parameters are a function, so each connection sends the viewport of
// its own moment.
const liveSocket = new LiveSocket("/live", Socket, {
  hooks,
  dom: {onPatchStart: patchStarts, onPatchEnd: returnCreditsFocus},
  params: () => ({_csrf_token: csrfToken, client: client()})
})

followSystemTheme()
document.documentElement.dataset.coreVersion = coreVersion()
// The state is read before the socket connects, so every hook reads it.
watchConnection()
// Taps on each map are answered before any hook announces one.
watchMapTaps()
liveSocket.connect()
startOfflineHost({hookDefinitions: hooks, socket: liveSocket})
registerServiceWorker()

// Exposed for debugging from the browser console, such as liveSocket.enableDebug().
window.liveSocket = liveSocket

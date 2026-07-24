/* ElectroMap - Map Layer */
var ChargerMap = (function() {
  var map = null;
  var markers = null;
  var userMarker = null;
  var userCircle = null;
  var onChargerSelect = null;
  var currentRoute = null;
  var routeMarkers = [];
  var routeDestination = null;

  // Navigation state
  var navActive = false;
  var navRoute = null;
  var navSteps = [];
  var navStepCoords = [];
  var navCurrentStep = 0;
  var navWatchId = null;
  var googleMap = null;
  var googleDirectionsRenderer = null;

  function init(callback) {
    onChargerSelect = callback;
    map = L.map('map', {
      center: [19.4326, -99.1332],
      zoom: 12,
      zoomControl: false,
      maxZoom: 18,
      minZoom: 3
    });
    L.control.zoom({ position: 'bottomright' }).addTo(map);
    markers = L.markerClusterGroup({
      maxClusterRadius: 50,
      spiderfyOnMaxZoom: true,
      showCoverageOnHover: false,
      zoomToBoundsOnClick: true,
      iconCreateFunction: function(cluster) {
        var count = cluster.getChildCount();
        var size = count > 50 ? 44 : 36;
        var fontSize = count > 50 ? 14 : 12;
        return L.divIcon({
          html: '<div class="charger-marker" style="width:' + size + 'px;height:' + size + 'px;font-size:' + fontSize + 'px;">' + count + '</div>',
          className: 'charger-cluster',
          iconSize: L.point(size, size)
        });
      }
    });
    map.addLayer(markers);
    updateTileLayer(false);
    setTimeout(function() { map.invalidateSize(); }, 100);
  }

  function updateTileLayer(isDark) {
    map.eachLayer(function(layer) {
      if (layer instanceof L.TileLayer) map.removeLayer(layer);
    });
    if (isDark) {
      L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
        attribution: '', subdomains: 'abcd', maxZoom: 20
      }).addTo(map);
    } else {
      L.tileLayer('https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png', {
        attribution: '', subdomains: 'abcd', maxZoom: 19
      }).addTo(map);
    }
    map.invalidateSize();
  }

  function clearMarkers() { markers.clearLayers(); }

  function addChargerMarkers(chargers) {
    markers.clearLayers();
    var added = 0;
    chargers.forEach(function(charger) {
      if (!charger.lat || !charger.lng) return;
      var colorClass = ChargerData.getMarkerColor(charger);
      var icon = L.divIcon({
        html: '<div class="charger-marker ' + colorClass + '"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"></path></svg></div>',
        className: 'charger-marker-wrapper',
        iconSize: [32, 32],
        iconAnchor: [16, 16]
      });
      var marker = L.marker([charger.lat, charger.lng], { icon: icon });
      marker.on('click', function() { if (onChargerSelect) onChargerSelect(charger); });
      var power = charger.connections.filter(function(c) { return c.powerKW; }).map(function(c) { return c.powerKW + ' kW'; }).join(', ') || 'N/A';
      marker.bindTooltip('<b>' + charger.name + '</b><br>' + charger.operator, {
        direction: 'top', offset: [0, -20], opacity: 0.95, className: 'charger-tooltip'
      });
      markers.addLayer(marker);
      added++;
    });
    console.log('[ElectroMap] Markers added:', added, 'of', chargers.length, 'chargers');
  }

  function setUserLocation(lat, lng) {
    if (userMarker) map.removeLayer(userMarker);
    if (userCircle) map.removeLayer(userCircle);
    var icon = L.divIcon({
      html: '<div style="width:16px;height:16px;background:#3b82f6;border:3px solid white;border-radius:50%;box-shadow:0 0 0 2px rgba(59,130,246,0.3),0 2px 8px rgba(0,0,0,0.3);"></div>',
      className: 'user-marker', iconSize: [16, 16], iconAnchor: [8, 8]
    });
    userMarker = L.marker([lat, lng], { icon: icon, zIndexOffset: 1000 }).addTo(map);
    userCircle = L.circle([lat, lng], { radius: 500, color: '#3b82f6', fillColor: '#3b82f6', fillOpacity: 0.1, weight: 1 }).addTo(map);
    map.setView([lat, lng], 13);
  }

  function getUserLocation() {
    return new Promise(function(resolve, reject) {
      if (!navigator.geolocation) { reject(new Error('No support')); return; }
      navigator.geolocation.getCurrentPosition(
        function(pos) { resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }); },
        function(err) { reject(err); },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
      );
    });
  }

  function centerOnLocation(lat, lng, zoom) { map.setView([lat, lng], zoom || 13); }
  function getBounds() { return map.getBounds(); }
  function getCenter() { var c = map.getCenter(); return { lat: c.lat, lng: c.lng }; }
  function getZoom() { return map.getZoom(); }
  function getRadius() {
    var bounds = map.getBounds();
    var center = bounds.getCenter();
    var ne = bounds.getNorthEast();
    var dist = center.distanceTo(ne) / 1000;
    return Math.min(Math.ceil(dist), 2000);
  }
  function onMapEvent(event, callback) { if (map) map.on(event, callback); }

  function showRoute(originLat, originLng, destLat, destLng, destName, stops) {
    if (currentRoute) { map.removeLayer(currentRoute); currentRoute = null; }
    routeMarkers.forEach(function(m) { map.removeLayer(m); });
    routeMarkers = [];
    routeDestination = { lat: destLat, lng: destLng, name: destName };

    var destIcon = L.divIcon({
      html: '<div style="width:32px;height:32px;background:#22c55e;border-radius:50%;border:3px solid white;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 8px rgba(0,0,0,0.3);"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2.5"><path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"/></svg></div>',
      className: '', iconSize: [32, 32], iconAnchor: [16, 16]
    });
    var destMarker = L.marker([destLat, destLng], { icon: destIcon }).addTo(map).bindPopup(destName);
    routeMarkers.push(destMarker);

    // Add charging stop markers
    if (stops && stops.length > 0) {
      stops.forEach(function(s) {
        var stopIcon = L.divIcon({
          html: '<div style="width:28px;height:28px;background:#f59e0b;border-radius:50%;border:3px solid white;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 6px rgba(0,0,0,0.3);font-size:12px;">⚡</div>',
          className: '', iconSize: [28, 28], iconAnchor: [14, 14]
        });
        var m = L.marker([s.charger.lat, s.charger.lng], { icon: stopIcon }).addTo(map).bindPopup('Parada: ' + s.charger.name);
        routeMarkers.push(m);
      });
    }

    var points = [[originLat, originLng]];
    if (stops) stops.forEach(function(s) { points.push([s.charger.lat, s.charger.lng]); });
    points.push([destLat, destLng]);
    var bounds = L.latLngBounds(points);
    map.fitBounds(bounds, { padding: [60, 60] });

    // Build OSRM waypoints
    var osrmPoints = originLng + ',' + originLat;
    if (stops) stops.forEach(function(s) { osrmPoints += ';' + s.charger.lng + ',' + s.charger.lat; });
    osrmPoints += ';' + destLng + ',' + destLat;

    var url = 'https://router.project-osrm.org/route/v1/driving/' + osrmPoints + '?overview=full&geometries=geojson&steps=true';
    fetch(url).then(function(r) { return r.json(); }).then(function(data) {
      if (data.code === 'Ok') {
        var route = data.routes[0];
        var coords = route.geometry.coordinates.map(function(c) { return [c[1], c[0]]; });
        currentRoute = L.polyline(coords, { color: '#3b82f6', weight: 5, opacity: 0.8 }).addTo(map);
        var distance = (route.distance / 1000).toFixed(1);
        var duration = Math.round(route.duration / 60);
        showNavPanel(route, distance, duration, stops);
      }
    }).catch(function(err) { console.error('Route error:', err); });
  }

  function showNavPanel(route, distance, duration, stops) {
    var panel = document.getElementById('navigation-panel');
    if (!panel) {
      panel = document.createElement('div');
      panel.id = 'navigation-panel';
      panel.className = 'navigation-panel';
      document.getElementById('map').appendChild(panel);
    }

    navStepCoords = [];
    var stepsHtml = '';
    if (route.legs) {
      route.legs.forEach(function(leg, legIdx) {
        if (!leg.steps) return;
        var isLastLeg = (legIdx === route.legs.length - 1);
        leg.steps.forEach(function(step, i) {
          if (!step.maneuver) return;

          var t = step.maneuver.type;
          // Skip intermediate arrive/depart steps between waypoints
          if (!isLastLeg && t === 'arrive') return;
          if (legIdx > 0 && i === 0 && t === 'depart') return;

          if (step.maneuver.location && step.maneuver.location.length >= 2) {
            navStepCoords.push({ lat: step.maneuver.location[1], lng: step.maneuver.location[0] });
          } else {
            navStepCoords.push(null);
          }

          var icon = '→';
          var instruction = '';
          if (t === 'arrive') { icon = '📍'; instruction = 'Llegaste a tu destino'; }
          else if (t === 'depart') { icon = '🚗'; instruction = step.name ? 'Sal por ' + step.name : 'Comienza a conducir'; }
          else if (t === 'turn') { icon = step.maneuver.modifier === 'right' ? '➡️' : '⬅️'; instruction = step.maneuver.modifier === 'right' ? 'Gira a la derecha' : 'Gira a la izquierda'; if (step.name) instruction += ' en ' + step.name; }
          else if (t === 'new name' || t === 'continue') { icon = '↑'; instruction = step.name ? 'Sigue por ' + step.name : 'Continúa recto'; }
          else if (t === 'roundabout') { icon = '🔄'; instruction = 'En la rotonda, toma la salida ' + (step.maneuver.exit || ''); }
          else { instruction = step.name || 'Continúa'; }

          var stepDist = (step.distance / 1000).toFixed(1);
          stepsHtml += '<div class="nav-step" data-km="' + stepDist + '"><div class="nav-step-icon">' + icon + '</div><div class="nav-step-info"><div class="nav-step-text">' + instruction + '</div><div class="nav-step-dist">' + stepDist + ' km</div></div></div>';
        });
      });
    }

          var icon = '→';
          var instruction = '';
          var t = step.maneuver.type;
          if (t === 'arrive') { icon = '📍'; instruction = 'Llegaste a tu destino'; }
          else if (t === 'depart') { icon = '🚗'; instruction = step.name ? 'Sal por ' + step.name : 'Comienza a conducir'; }
          else if (t === 'turn') { icon = step.maneuver.modifier === 'right' ? '➡️' : '⬅️'; instruction = step.maneuver.modifier === 'right' ? 'Gira a la derecha' : 'Gira a la izquierda'; if (step.name) instruction += ' en ' + step.name; }
          else if (t === 'new name' || t === 'continue') { icon = '↑'; instruction = step.name ? 'Sigue por ' + step.name : 'Continúa recto'; }
          else if (t === 'roundabout') { icon = '🔄'; instruction = 'En la rotonda, toma la salida ' + (step.maneuver.exit || ''); }
          else { instruction = step.name || 'Continúa'; }

          var stepDist = (step.distance / 1000).toFixed(1);
          stepsHtml += '<div class="nav-step" data-km="' + stepDist + '"><div class="nav-step-icon">' + icon + '</div><div class="nav-step-info"><div class="nav-step-text">' + instruction + '</div><div class="nav-step-dist">' + stepDist + ' km</div></div></div>';
        });
      });
    }

    // Interleave charging stops with directions based on distance
    if (stops && stops.length > 0) {
      var stepsEl = document.createElement('div');
      stepsEl.innerHTML = stepsHtml;
      var stepDivs = Array.from(stepsEl.children);
      var cumulativeKm = 0;
      var stopIdx = 0;

      // Calculate cumulative km for each step
      stepDivs.forEach(function(div) {
        cumulativeKm += parseFloat(div.dataset.km) || 0;
        // Insert stops that should appear before/after this step
        while (stopIdx < stops.length && stops[stopIdx].distFromStart <= cumulativeKm) {
          var s = stops[stopIdx];
          var stopDiv = document.createElement('div');
          stopDiv.className = 'nav-step';
          stopDiv.style.cssText = 'background:rgba(245,158,11,0.1);border-left:3px solid #f59e0b;';
          stopDiv.innerHTML = '<div class="nav-step-icon">⚡</div><div class="nav-step-info"><div class="nav-step-text" style="font-weight:600;">Parada: ' + s.charger.name + '</div><div class="nav-step-dist">' + (s.charger.operator || '') + ' · ' + s.distFromStart.toFixed(0) + ' km</div></div>';
          stepsEl.insertBefore(stopDiv, div);
          stopIdx++;
        }
      });
      // Add remaining stops at the end
      while (stopIdx < stops.length) {
        var s2 = stops[stopIdx];
        var stopDiv2 = document.createElement('div');
        stopDiv2.className = 'nav-step';
        stopDiv2.style.cssText = 'background:rgba(245,158,11,0.1);border-left:3px solid #f59e0b;';
        stopDiv2.innerHTML = '<div class="nav-step-icon">⚡</div><div class="nav-step-info"><div class="nav-step-text" style="font-weight:600;">Parada: ' + s2.charger.name + '</div><div class="nav-step-dist">' + (s2.charger.operator || '') + ' · ' + s2.distFromStart.toFixed(0) + ' km</div></div>';
        stepsEl.appendChild(stopDiv2);
        stopIdx++;
      }
      stepsHtml = stepsEl.innerHTML;
    } else {
      // Rebuild stepsHtml with proper IDs
      var tmpEl = document.createElement('div');
      tmpEl.innerHTML = stepsHtml;
      stepsHtml = '';
      var idx = 0;
      Array.from(tmpEl.children).forEach(function(div) {
        stepsHtml += div.outerHTML;
        idx++;
      });
    }

    var durationText = duration >= 60 ? Math.floor(duration / 60) + 'h ' + (duration % 60) + ' min' : duration + ' min';
    panel.innerHTML = '<div class="nav-header"><div class="nav-summary"><span class="nav-distance">' + distance + ' km</span><span class="nav-time">· ' + durationText + '</span></div><button class="nav-close" onclick="ChargerMap.closeNavigation()">✕</button></div><div class="nav-steps">' + stepsHtml + '</div><div class="nav-actions"><button class="nav-start-btn" onclick="ChargerMap.startNavigation()">Iniciar ruta</button><button class="nav-google-btn" onclick="ChargerMap.openNavigation()">Google Maps</button></div>';
  }

  // Voice navigation
  function speak(text) {
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      var utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = 'es-MX';
      utterance.rate = 1.0;
      utterance.pitch = 1.0;
      window.speechSynthesis.speak(utterance);
    }
  }

  function startNavigation() {
    if (!routeDestination) return;
    navActive = true;
    navCurrentStep = 0;
    speak('Navegación iniciada. Sigue las instrucciones en pantalla.');

    // Start GPS tracking
    if (navigator.geolocation) {
      navWatchId = navigator.geolocation.watchPosition(
        function(pos) {
          if (!navActive) return;
          var lat = pos.coords.latitude;
          var lng = pos.coords.longitude;

          // Update user marker
          if (userMarker) {
            userMarker.setLatLng([lat, lng]);
          }

          // Check if near destination
          var distToDest = getDistance(lat, lng, routeDestination.lat, routeDestination.lng);
          if (distToDest < 0.05) { // 50 meters
            speak('Has llegado a tu destino.');
            stopNavigation();
            return;
          }

          // Update current step based on position
          updateNavStep(lat, lng);
        },
        function(err) { console.error('GPS error:', err); },
        { enableHighAccuracy: true, timeout: 5000, maximumAge: 2000 }
      );
    }

    // Keep screen awake
    if ('wakeLock' in navigator) {
      navigator.wakeLock.request('screen').catch(function() {});
    }

    updateNavButton(true);
  }

  function stopNavigation() {
    navActive = false;
    if (navWatchId) {
      navigator.geolocation.clearWatch(navWatchId);
      navWatchId = null;
    }
    window.speechSynthesis.cancel();
    updateNavButton(false);
  }

  function updateNavButton(active) {
    var btn = document.querySelector('.nav-start-btn');
    if (btn) {
      if (active) {
        btn.textContent = '⏹ Detener navegación';
        btn.className = 'nav-start-btn stop';
        btn.onclick = function() { closeNavigation(); };
      } else {
        btn.textContent = '🔊 Iniciar ruta con voz';
        btn.className = 'nav-start-btn';
        btn.onclick = startNavigation;
      }
    }
  }

  function updateNavStep(lat, lng) {
    var steps = document.querySelectorAll('.nav-step');
    if (!steps.length) return;

    // Check if we're near the destination (last step)
    if (navCurrentStep >= navStepCoords.length - 1) {
      var destCoord = navStepCoords[navStepCoords.length - 1];
      if (destCoord) {
        var distToDest = getDistance(lat, lng, destCoord.lat, destCoord.lng);
        if (distToDest < 0.05) {
          speak('Has llegado a tu destino.');
          stopNavigation();
          return;
        }
      }
      return;
    }

    // Get next step coordinates
    var nextCoord = navStepCoords[navCurrentStep + 1];
    if (!nextCoord) return;

    // Calculate distance to next step
    var distToNext = getDistance(lat, lng, nextCoord.lat, nextCoord.lng);
    console.log('Step', navCurrentStep + 1, '- Dist to next:', distToNext.toFixed(3), 'km');

    // If within 100 meters of next step, advance
    if (distToNext < 0.1) {
      navCurrentStep++;
      console.log('Advanced to step', navCurrentStep);

      // Highlight current step
      steps.forEach(function(s) { s.classList.remove('active'); });
      if (steps[navCurrentStep]) {
        steps[navCurrentStep].classList.add('active');

        // Speak instruction
        var instruction = steps[navCurrentStep].querySelector('.nav-step-text');
        if (instruction) {
          speak(instruction.textContent);
        }

        // Scroll to current step
        steps[navCurrentStep].scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }
  }

  function getDistance(lat1, lon1, lat2, lon2) {
    var R = 6371;
    var dLat = (lat2 - lat1) * Math.PI / 180;
    var dLon = (lon2 - lon1) * Math.PI / 180;
    var a = Math.sin(dLat/2) * Math.sin(dLat/2) +
            Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
            Math.sin(dLon/2) * Math.sin(dLon/2);
    var c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
    return R * c;
  }

  function openNavigation() {
    if (routeDestination) {
      window.open('https://www.google.com/maps/dir/?api=1&destination=' + routeDestination.lat + ',' + routeDestination.lng + '&travelmode=driving', '_blank');
    }
  }

  function closeNavigation() {
    stopNavigation();
    var panel = document.getElementById('navigation-panel');
    if (panel) panel.remove();
    if (currentRoute) { map.removeLayer(currentRoute); currentRoute = null; }
    routeMarkers.forEach(function(m) { map.removeLayer(m); });
    routeMarkers = [];
    routeDestination = null;
  }

  function removeRouteLayer(layer) { if (layer) map.removeLayer(layer); }

  return {
    init: init, updateTileLayer: updateTileLayer, clearMarkers: clearMarkers,
    addChargerMarkers: addChargerMarkers, setUserLocation: setUserLocation,
    getUserLocation: getUserLocation, centerOnLocation: centerOnLocation,
    getBounds: getBounds, getCenter: getCenter, getZoom: getZoom,
    getRadius: getRadius, onMapEvent: onMapEvent, showRoute: showRoute,
    openNavigation: openNavigation, closeNavigation: closeNavigation,
    startNavigation: startNavigation, stopNavigation: stopNavigation,
    removeRouteLayer: removeRouteLayer
  };
})();
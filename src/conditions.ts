/** GPS + Open-Meteo; used by the Log tab on save and by the kiosk at session start. */
export const fetchRangeConditionsLine = (): Promise<{ line: string | null; error: string | null }> =>
  new Promise((resolve) => {
    if (!navigator.geolocation) {
      resolve({ line: null, error: "Geolocation not supported in this browser." });
      return;
    }
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const { latitude, longitude } = pos.coords;
        try {
          const u = new URL("https://api.open-meteo.com/v1/forecast");
          u.searchParams.set("latitude", String(latitude));
          u.searchParams.set("longitude", String(longitude));
          u.searchParams.set("current", "temperature_2m,relative_humidity_2m,wind_speed_10m,wind_direction_10m");
          u.searchParams.set("wind_speed_unit", "mph");
          u.searchParams.set("timezone", "auto");
          const r = await fetch(u.toString());
          const j = (await r.json()) as {
            current?: {
              temperature_2m?: number;
              relative_humidity_2m?: number;
              wind_speed_10m?: number;
              wind_direction_10m?: number;
            };
          };
          const c = j.current;
          const windDeg = c?.wind_direction_10m ?? 0;
          const dirs = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
          const windCardinal = dirs[Math.round(windDeg / 45) % 8] ?? "";
          const line = `Lat/Lon ${latitude.toFixed(4)}, ${longitude.toFixed(4)} | ${c?.temperature_2m ?? "?"}°C | RH ${c?.relative_humidity_2m ?? "?"}% | Wind ${c?.wind_speed_10m ?? "?"} mph ${windCardinal} (${Math.round(windDeg)}°)`;
          resolve({ line, error: null });
        } catch {
          resolve({ line: null, error: "Weather lookup failed." });
        }
      },
      () => resolve({ line: null, error: "Location denied or unavailable." }),
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 },
    );
  });

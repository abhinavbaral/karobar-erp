// Where the phone is at check-in (for the office map). Never blocks a check-in: no permission, no fix in 8 s → no location.
import * as Location from 'expo-location'
let asked = null
export async function hereNow() {
  try {
    if (!asked) asked = Location.requestForegroundPermissionsAsync()
    const { status } = await asked
    if (status !== 'granted') return null
    const fix = await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
      new Promise(res => setTimeout(() => res(null), 8000)),
    ])
    return fix ? { lat: +fix.coords.latitude.toFixed(6), lng: +fix.coords.longitude.toFixed(6), acc: Math.round(fix.coords.accuracy || 0) } : null
  } catch { return null }
}

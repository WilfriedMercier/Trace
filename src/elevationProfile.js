const EARTH_RADIUS_METERS = 6371008.8

function getHorizontalDistance(first, second) {
  const radians = Math.PI / 180
  const firstLatitude = first[1] * radians
  const secondLatitude = second[1] * radians
  const latitudeDifference = (second[1] - first[1]) * radians
  const longitudeDifference = (second[0] - first[0]) * radians
  const haversine =
    Math.sin(latitudeDifference / 2) ** 2 +
    Math.cos(firstLatitude) *
      Math.cos(secondLatitude) *
      Math.sin(longitudeDifference / 2) ** 2

  return (
    2 *
    EARTH_RADIUS_METERS *
    Math.asin(Math.min(1, Math.sqrt(haversine)))
  )
}

export function buildElevationProfile(track) {
  const samples = []
  let distance = 0
  let ascent = 0
  let descent = 0

  track.geojson.features.forEach((feature) => {
    let previousPosition = null

    feature.geometry.coordinates.forEach((position) => {
      if (previousPosition) {
        distance += getHorizontalDistance(previousPosition, position)
        const elevationChange = position[2] - previousPosition[2]
        if (elevationChange > 0) ascent += elevationChange
        if (elevationChange < 0) descent -= elevationChange
      }

      samples.push({
        coordinates: [position[0], position[1]],
        distance,
        elevation: position[2],
        ascent,
        descent,
      })
      previousPosition = position
    })
  })

  return samples
}

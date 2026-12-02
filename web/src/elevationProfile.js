const EARTH_RADIUS_METERS = 6371008.8
const SMOOTHED_SAMPLE_INTERVAL_METERS = 5
const SMOOTHING_WINDOW_METERS = 10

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

function interpolateElevation(profile, distance) {
  let lower = 0
  let upper = profile.length - 1

  while (lower < upper) {
    const middle = Math.floor((lower + upper) / 2)
    if (profile[middle].distance < distance) {
      lower = middle + 1
    } else {
      upper = middle
    }
  }

  while (
    lower + 1 < profile.length &&
    profile[lower + 1].distance === distance
  ) {
    lower += 1
  }

  const second = profile[lower]
  if (second.distance === distance || lower === 0) return second.elevation

  const first = profile[lower - 1]
  const distanceSpan = second.distance - first.distance
  if (distanceSpan <= 0) return second.elevation

  const ratio = (distance - first.distance) / distanceSpan
  return first.elevation + (second.elevation - first.elevation) * ratio
}

export function buildElevationProfile(track) {
  const samples = []
  let distance = 0
  let ascent = 0
  let descent = 0

  track.geojson.features.forEach((feature, segmentIndex) => {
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
        segmentIndex,
        fileId: feature.properties?.fileId ?? null,
        color: feature.properties?.color ?? null,
      })
      previousPosition = position
    })
  })

  return samples
}

export function combineTracksForElevationProfile(tracks, name) {
  return {
    fileId: 'folder-total',
    fileName: 'Total.geojson',
    displayName: `Total — ${name}`,
    color: tracks[0]?.color ?? '#d12f2f',
    geojson: {
      type: 'FeatureCollection',
      features: tracks.flatMap((track) =>
        track.geojson.features.map((feature) => ({
          ...feature,
          properties: {
            ...feature.properties,
            fileId: track.fileId,
            color: track.color,
          },
        })),
      ),
    },
  }
}

export function summarizeTrack(track) {
  const profile = buildElevationProfile(track)
  let uphillDistance = 0
  let downhillDistance = 0
  let uphillElevation = 0
  let downhillElevation = 0

  for (let index = 1; index < profile.length; index += 1) {
    const previous = profile[index - 1]
    const current = profile[index]
    const segmentDistance = current.distance - previous.distance
    if (segmentDistance <= 0) continue

    const elevationChange = current.elevation - previous.elevation
    if (elevationChange > 0) {
      uphillDistance += segmentDistance
      uphillElevation += elevationChange
    } else if (elevationChange < 0) {
      downhillDistance += segmentDistance
      downhillElevation -= elevationChange
    }
  }

  const finalSample = profile.at(-1)
  return {
    distance: finalSample?.distance ?? 0,
    ascent: finalSample?.ascent ?? 0,
    descent: finalSample?.descent ?? 0,
    averageUphillGrade:
      uphillDistance > 0 ? (uphillElevation / uphillDistance) * 100 : null,
    averageDownhillGrade:
      downhillDistance > 0
        ? -(downhillElevation / downhillDistance) * 100
        : null,
  }
}

function buildSmoothedElevationProfile(profile) {
  if (profile.length < 2) {
    return profile.map(({ distance, elevation }) => ({ distance, elevation }))
  }

  const totalDistance = profile.at(-1).distance
  if (totalDistance <= 0) {
    return profile.map(({ distance, elevation }) => ({ distance, elevation }))
  }

  const intervalCount = Math.max(
    1,
    Math.ceil(totalDistance / SMOOTHED_SAMPLE_INTERVAL_METERS),
  )
  const sampleInterval = totalDistance / intervalCount
  const resampledProfile = Array.from(
    { length: intervalCount + 1 },
    (_, index) => {
      const distance =
        index === intervalCount ? totalDistance : index * sampleInterval
      return {
        distance,
        elevation: interpolateElevation(profile, distance),
      }
    },
  )
  const radius = Math.max(
    1,
    Math.round(SMOOTHING_WINDOW_METERS / (2 * sampleInterval)),
  )
  const elevationPrefixSums = [0]

  resampledProfile.forEach((sample) => {
    elevationPrefixSums.push(elevationPrefixSums.at(-1) + sample.elevation)
  })

  return resampledProfile.map((sample, index) => {
    const firstIndex = Math.max(0, index - radius)
    const lastIndex = Math.min(resampledProfile.length - 1, index + radius)
    if (firstIndex !== index - radius || lastIndex !== index + radius) {
      return sample
    }

    const elevationSum =
      elevationPrefixSums[lastIndex + 1] - elevationPrefixSums[firstIndex]

    return {
      distance: sample.distance,
      elevation: elevationSum / (lastIndex - firstIndex + 1),
    }
  })
}

export function buildLocalGradeProfile(profile) {
  const smoothedProfile = buildSmoothedElevationProfile(profile)

  return smoothedProfile.map((sample, index) => {
    const first = smoothedProfile[Math.max(0, index - 1)]
    const last =
      smoothedProfile[Math.min(smoothedProfile.length - 1, index + 1)]
    const horizontalDistance = last.distance - first.distance
    const gradePercent =
      horizontalDistance > 0
        ? ((last.elevation - first.elevation) / horizontalDistance) * 100
        : 0

    return {
      distance: sample.distance,
      gradePercent,
    }
  })
}

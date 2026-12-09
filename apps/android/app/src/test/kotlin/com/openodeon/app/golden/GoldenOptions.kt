package com.openodeon.app.golden

import com.dropbox.differ.SimpleImageComparator
import com.github.takahirom.roborazzi.RoborazziOptions

/**
 * How a golden image is compared with its reference. A pixel counts as changed past a colour
 * distance of 0.02, about two levels of 255 on every channel: gradients round differently on
 * macOS, where the references are recorded, and on Linux, where CI compares them. Roborazzi's
 * own limit (0.007) is under one such step.
 */
val goldenOptions = RoborazziOptions(
    compareOptions = RoborazziOptions.CompareOptions(imageComparator = SimpleImageComparator(maxDistance = 0.02f)),
)

# The options for the first start of a reinstall. Slurped input: the current
# options, the copy saved by the previous installation, the add-on manifest.
#
# A saved value comes back only where the option still exists and still has
# its default — whatever was typed in before the first start wins.
.[0] as $current | .[1] as $saved | .[2].options as $defaults
| $current + ($saved | with_entries(select(
    .key as $k | ($current | has($k)) and $current[$k] == $defaults[$k]
  )))

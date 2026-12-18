# Codevember 2026

One mini project per day during November 2026, by [Theo Tillberg](https://x.com/theo_t). Not every day, and that's fine.

Following the prompt list shared by [@thespite](https://x.com/thespite/status/2116974998212772095).

Live: https://ttillberg.github.io/codevember-2026/

<!-- days:start -->
| Day | Word | Experiment | Source |
| --- | --- | --- | --- |
| 01 | Fold | [View](https://ttillberg.github.io/codevember-2026/01/) | [Code](https://github.com/ttillberg/codevember-2026/tree/main/01) |
| 02 | Shatter | [View](https://ttillberg.github.io/codevember-2026/02/) | [Code](https://github.com/ttillberg/codevember-2026/tree/main/02) |
| 03 | Melt | [View](https://ttillberg.github.io/codevember-2026/03/) | [Code](https://github.com/ttillberg/codevember-2026/tree/main/03) |
| 04 | Tangle | [View](https://ttillberg.github.io/codevember-2026/04/) | [Code](https://github.com/ttillberg/codevember-2026/tree/main/04) |
| 05 | Moss | [View](https://ttillberg.github.io/codevember-2026/05/) | [Code](https://github.com/ttillberg/codevember-2026/tree/main/05) |
| 06 | Orrery | [View](https://ttillberg.github.io/codevember-2026/06/) | [Code](https://github.com/ttillberg/codevember-2026/tree/main/06) |
| 07 | Hollow | [View](https://ttillberg.github.io/codevember-2026/07/) | [Code](https://github.com/ttillberg/codevember-2026/tree/main/07) |
| 08 | Tesseract | [View](https://ttillberg.github.io/codevember-2026/08/) | [Code](https://github.com/ttillberg/codevember-2026/tree/main/08) |
| 09 | Membrane | [View](https://ttillberg.github.io/codevember-2026/09/) | [Code](https://github.com/ttillberg/codevember-2026/tree/main/09) |
| 10 | Caustic | — | — |
| 11 | Rust | — | — |
| 12 | Feather | [View](https://ttillberg.github.io/codevember-2026/12/) | [Code](https://github.com/ttillberg/codevember-2026/tree/main/12) |
| 13 | Labyrinth | [View](https://ttillberg.github.io/codevember-2026/13/) | [Code](https://github.com/ttillberg/codevember-2026/tree/main/13) |
| 14 | Tension | [View](https://ttillberg.github.io/codevember-2026/14/) | [Code](https://github.com/ttillberg/codevember-2026/tree/main/14) |
| 15 | Mirage | — | — |
| 16 | Spore | [View](https://ttillberg.github.io/codevember-2026/16/) | [Code](https://github.com/ttillberg/codevember-2026/tree/main/16) |
| 17 | Kelp | [View](https://ttillberg.github.io/codevember-2026/17/) | [Code](https://github.com/ttillberg/codevember-2026/tree/main/17) |
| 18 | Pendulum | [View](https://ttillberg.github.io/codevember-2026/18/) | [Code](https://github.com/ttillberg/codevember-2026/tree/main/18) |
| 19 | Erosion | [View](https://ttillberg.github.io/codevember-2026/19/) | [Code](https://github.com/ttillberg/codevember-2026/tree/main/19) |
| 20 | Cocoon | [View](https://ttillberg.github.io/codevember-2026/20/) | [Code](https://github.com/ttillberg/codevember-2026/tree/main/20) |
| 21 | Bolt | [View](https://ttillberg.github.io/codevember-2026/21/) | [Code](https://github.com/ttillberg/codevember-2026/tree/main/21) |
| 22 | Echo | [View](https://ttillberg.github.io/codevember-2026/22/) | [Code](https://github.com/ttillberg/codevember-2026/tree/main/22) |
| 23 | Magma | — | — |
| 24 | Nest | [View](https://ttillberg.github.io/codevember-2026/24/) | [Code](https://github.com/ttillberg/codevember-2026/tree/main/24) |
| 25 | Veil | [View](https://ttillberg.github.io/codevember-2026/25/) | [Code](https://github.com/ttillberg/codevember-2026/tree/main/25) |
| 26 | Anamorph | [View](https://ttillberg.github.io/codevember-2026/26/) | [Code](https://github.com/ttillberg/codevember-2026/tree/main/26) |
| 27 | Burrow | [View](https://ttillberg.github.io/codevember-2026/27/) | [Code](https://github.com/ttillberg/codevember-2026/tree/main/27) |
| 28 | Hive | [View](https://ttillberg.github.io/codevember-2026/28/) | [Code](https://github.com/ttillberg/codevember-2026/tree/main/28) |
| 29 | Portal | [View](https://ttillberg.github.io/codevember-2026/29/) | [Code](https://github.com/ttillberg/codevember-2026/tree/main/29) |
| 30 | Dissolve | [View](https://ttillberg.github.io/codevember-2026/30/) | [Code](https://github.com/ttillberg/codevember-2026/tree/main/30) |
<!-- days:end -->

## Working on it

```sh
pnpm install
pnpm new 05          # scaffold day 05 from template/
pnpm -C 05 dev       # dev server for one day
pnpm build           # build every day into dist/, regenerate index + this table
```

See [docs/GUIDELINES.md](docs/GUIDELINES.md).

### Before and after

A change you can see should show itself in its pull request: one picture, before on the left and after on the right. As well as it can be done, and only where it tells something. It must cost next to nothing and never bend the code or the way of working to get it.

The cheap way is to take the first picture early. Once you know what is going to change, and before changing it, grab the view that shows it (`pnpm grab NN`, into `NN/process/`). Then work towards the result, grabbing as you go as the guidelines already ask. When it is done, the first grab and the last are the two references, for free: same view, same size.

```sh
ffmpeg -i NN/process/<first>.png -i NN/process/<last>.png -filter_complex hstack -q:v 4 NN/about/before-after.jpg
```

Commit that one file (it is written over each time, and the build does not ship it) and put it in the pull request body by its address at the commit:

```md
![before and after](https://raw.githubusercontent.com/ttillberg/codevember-2026/<commit>/NN/about/before-after.jpg)
```

Leave it out when there is nothing to see (logic, performance, docs), when the change is motion that a still does not show (a clip in `NN/process/` is enough, say so in the text), or when getting the same view twice would take real work.

## License

MIT

# Choice Battle compendium

A tier list maker and guide for the Warcraft III map **Choice Battle** (3.10.2 Beta6): all 149 characters, what
every ability does, and all the items.

![The tier list maker](docs/screenshot.png)

## What you can do

- **Tier list:** drag characters into SS, S, A, B, C, D and F. You can also click a few and then click a tier. Tiers
  can be renamed, recoloured, added and removed. On a phone, hold a character for a moment to pick it up.
- **Save image:** downloads your list as a PNG, or copies it so you can paste it into a chat.
- **Copy share link:** the link holds the whole list. Whoever opens it can change it and keep their own copy.
- **Characters:** stats, abilities, other forms, recommended items and player notes. Search works on names and on
  effects such as "stun" or "invisible".
- **3D models:** press **Show 3D model** on a character's page to turn them around, zoom in and play their animations.
- **Items:** prices, effects, recipes and who uses them.

Lists are saved in your own browser. There are no accounts.

## Open it

Download the project (**Code → Download ZIP**), unzip it and open `index.html`. Nothing needs installing.
Notes only show on the website version, because browsers block them when the page is opened from a folder.

## Add tips and combos

Every character has a page in [`notes/`](notes). Press **Edit notes on GitHub** on a character's page, or open the file
here and press the pencil. Write under Tips, Combos or Matchups; lines that start with `- ` become bullet points. If you
don't have write access, GitHub makes a copy for you and offers to send your change back.

## Update to a new map version

You need Python with Pillow (`pip install pillow`), Node.js and the Warcraft III folder with Choice installed.

```
python tools/update.py "<Warcraft III>\Maps\Download\<Choice map>.w3x" "<Warcraft III>"
python tools/models.py "<Warcraft III>\Maps\Download\<Choice map>.w3x" "<Warcraft III>"
```

The first rebuilds `data/` and `img/` from the map, and leaves your notes alone. The second rebuilds the 3D models in
`models/`. Check that everything still fits together with:

```
node --test tests/core.test.js tests/model.test.js
```

## Credits

This is a fan project and isn't made by the map's authors. Character texts, icons and 3D models come from the map; the characters
belong to their original creators.

- **Choice Battle:** original author Vadik29, current author PinkieNecro/DBFag ([vk.com/opchoice](https://vk.com/opchoice))
- **Map help:** Wolkern, MarkSpartak, Hirako321, Amir, Andreich, Infernal, Winter, Diano256, NeikyL, Uchiha.sasuke01,
  Motorka3, Kurohitsugi, OJIEHb, terin000, kakaroto228, bkmz, madaras0, null, Famouzy, No_Dust, Doubleutf01, Dessar383,
  Chevalier, AnimeRandom, 10th_Crusade, Starheart, Black_XeSHTeG, Beluga, Zanka
- **Models:** hnZiNai, EbonyStalioni, Neilc, Toma, Golden Egg

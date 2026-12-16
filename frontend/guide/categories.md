# Managing Categories

Categories are folders for your images. They can hold images **and** other
categories, so you can build a tree like `Histology → Week 3 → Lab slides`.

Open **Manage → Categories** to see the full tree.

![The Manage Categories window](images/categories-manage.png)

## Add a category

1. Click the **+** next to _Top level_ or next to any category
   (makes a sub-category).
2. Type a name and press **Create**.

![Adding a category](images/category-add.png)

::: warning Names must be unique among siblings
Two categories inside the same parent can't share a name — pick a slightly
different one.
:::

## Choose a tile cover

On Browse, click **Set card image** on the category tile. Pick an image
from the category or its sub-categories, or choose **Upload cover** to
use a JPEG, PNG or WebP file up to 5 MB. Check the preview and click
**Save**. The file is used only for the tile, so even an empty category
can have a cover. Everyone who can see the tile can see its cover.

Use **Replace cover** to upload another file, or **Clear** and **Save**
to return to the folder icon. **Cancel** leaves the current cover alone.

## Reorder categories

Drag a category up or down in the **Manage Categories** list (opened from
**Manage → Categories**) to change the
order students see it. You can also drag tiles on the **Home** page.

## Collections in the tree

The **Manage Categories** window also lists the collections filed in each
category, in the same order they appear on Home — with a collection icon,
a lock or eye-off cue when the collection is Private or Hidden, and its
image count. Click a collection's name to open its page. To edit the
images instead, choose **⋮ → Manage Images**.

- Drag a collection to reorder it among its siblings or nest it under a
  different category. A collection is always a leaf: nothing can go inside
  one, and dragging it to the top level is not possible. **Move** changes
  the category, not the collection's ownership or type. Only the legacy
  layout offers **Convert to personal collection**.
- Depending on your permissions, the collection's **⋮** menu offers
  **Manage Images**, **Move**, **Convert to category** (sequence collections —
  linked images are dropped and saved views and labels are lost, so read
  the confirmation), and **Delete** (images that live in it go to
  **Recently deleted**).
- A leaf category's **⋮** menu offers **Convert to collection** — its
  images become the members of a new collection filed in the same spot,
  keeping the name, cover and restrictions.

## Turning a category into a collection

Some collections end up duplicating the category their images live in —
the same set of images in both places, one as a Browse folder and one as
a collection. The **One-category duplicates…** button at the bottom of
the **Manage Categories** window opens a report of these pairs: every
collection whose members all live in a single category.

- A pair where the collection is an **exact copy** of the category —
  the same images, and the category has no sub-categories or other
  collections — offers **Convert**. Converting moves the images into the
  collection (keeping their order, saved views and labels), carries the
  category's restrictions and Hidden state onto the collection, files
  the collection where the category sat, and deletes the emptied
  category. Students see exactly the same images before and after.
  Convert refuses — saying what to adjust first — when converting could
  widen access: the collection must sit beside the category, have no
  student or staff owners, and have an audience that is open or already
  matches the category's.
- Every other pair describes what differs — extra images in the
  category, sub-categories, or other collections the category holds —
  so you can tidy it by hand first. Nothing is converted automatically.

## Move a category (make it a sub-category)

- Click the **move arrow** on a category tile on the **Home** page, then
  pick the new parent (including _top level_).
- Or drag a category onto another category — in the Manage list or on the
  Home grid — to nest it inside.

![Editing a category](images/category-edit.png)

## Rename, restrict, or hide a category

Click the **pencil** next to a category to rename it or change who can see
it — the **Visible to** radio:

- **Public** – everyone (the default).
- **Restricted** – specific programs and groups. Picking programs or groups
  limits the category to students in them (see
  [Managing Groups](groups)).

To hide a category from students, click **Hide Category** next to the
dialog title: hidden categories (and everything inside them) disappear for
students but stay visible to you in grey. A hidden restricted category
keeps its program and group picks — showing it again restores them
unchanged.

You can also click the **eye** in the list to hide or show a category
directly.

![A hidden category](images/category-hidden.png)

## Delete a category

Click the **trash** icon and confirm.

If the category or any of its sub-categories contains collections, move
or remove those collections before deleting the category.

- Images inside the category and its sub-categories go to **Recently
  deleted** instead of moving to _Uncategorized_. An administrator can
  restore them to a different location. The confirmation shows the image
  count when available.
- Sub-categories **are** deleted with it. The confirmation tells you how
  many.

![Deleting a category](images/category-delete.png)

UPDATE "AboutPage"
SET
  "title" = replace("title", 'فروشگاه کاظمی', 'Persoona'),
  "intro" = replace("intro", 'فروشگاه کاظمی', 'Persoona'),
  "story" = replace("story", 'فروشگاه کاظمی', 'Persoona'),
  "mission" = replace("mission", 'فروشگاه کاظمی', 'Persoona'),
  "vision" = replace("vision", 'فروشگاه کاظمی', 'Persoona'),
  "contactText" = replace("contactText", 'فروشگاه کاظمی', 'Persoona')
WHERE
  "title" LIKE '%فروشگاه کاظمی%'
  OR "intro" LIKE '%فروشگاه کاظمی%'
  OR "story" LIKE '%فروشگاه کاظمی%'
  OR "mission" LIKE '%فروشگاه کاظمی%'
  OR "vision" LIKE '%فروشگاه کاظمی%'
  OR "contactText" LIKE '%فروشگاه کاظمی%';

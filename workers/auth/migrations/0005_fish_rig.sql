-- Оснащення (вудка, котушка, волосінь, гачок, грузило, наживка), на яке зловили рибу. JSON: {"rod":"…","bait":"…"}
ALTER TABLE fish_catches ADD COLUMN rig TEXT NOT NULL DEFAULT '{}';

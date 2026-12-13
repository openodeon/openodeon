-- An image's ThumbHash (about 25 bytes, in base64): what the apps draw while the image loads.
-- The server makes it from the file's pixels when the file is stored, and a media item carries
-- its file's. The files that exist get theirs from the job `media.thumbhashes`, which the server
-- enqueues when it starts: SQL cannot read pixels.
ALTER TABLE files ADD COLUMN thumbhash text;
ALTER TABLE media ADD COLUMN thumbhash text;

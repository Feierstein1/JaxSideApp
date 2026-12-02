-- D280: a topic has a title and the creator's own post (up to 2000 characters, like a post).
ALTER TABLE "CityTopic" ALTER COLUMN "description" TYPE VARCHAR(2000);

import json
from urllib.parse import parse_qs, urlsplit

import httpx
import pytest

from cinema.errors import Problem
from cinema.jellyfin import Jellyfin, public_item

ID = "b" * 32
ITEM = {"Id": ID, "Name": "A film", "Type": "Movie", "RunTimeTicks": 1200_000_000,
        "Path": "/private/media/movie.mkv", "MediaSources": [{"Path": "secret-url"}],
        "MediaStreams": [{"Type": "Audio", "Index": 1}, {"Type": "Subtitle", "Index": 2}]}


def test_public_metadata_excludes_paths_credentials():
    result = public_item(ITEM)
    assert "Path" not in result and "MediaSources" not in result
    assert result["duration"] == 120 and result["audio"][0]["index"] == 1


@pytest.mark.parametrize("force,subtitle,transcode", [
    (True, -1, True), (True, 2, True), (False, -1, False), (False, 2, True),
])
async def test_playback_negotiation_and_private_urls(config, force, subtitle, transcode):
    config.jellyfin_force_transcode = force
    requests = []
    def remote(request):
        requests.append(request)
        if "PlaybackInfo" in request.url.path:
            return httpx.Response(200, json={"PlaySessionId": "play", "MediaSources": [{"Id": "source",
                "DefaultAudioStreamIndex": 1, "SupportsDirectPlay": True,
                "TranscodingUrl": f"/Videos/{ID}/master.m3u8?MediaSourceId=source"}]})
        return httpx.Response(200, json=ITEM)
    async with httpx.AsyncClient(transport=httpx.MockTransport(remote)) as http:
        jellyfin = Jellyfin(config, http)
        jellyfin.ready = True
        source = await jellyfin.resolve(ID, 10, 1, subtitle)
    body = json.loads(requests[-1].content)
    assert body["EnableDirectPlay"] is not transcode
    assert body["EnableDirectStream"] is not transcode
    assert body["AllowVideoStreamCopy"] is not transcode
    assert body["MaxStreamingBitrate"] == (config.video_bitrate + 256_000 if transcode else 200_000_000)
    assert source.transcoded is transcode
    assert source.seek == 10
    assert source.worker()["seek"] == source.worker()["offset"] == 10
    assert source.offset == 10
    assert source.url.startswith("http://jellyfin:8096/")
    assert "jellyfin-secret" not in source.url
    assert source.worker()["audio_index"] == (None if transcode else 1)


async def test_disallowed_or_missing_tracks_rejected_before_playback(config):
    async with httpx.AsyncClient(transport=httpx.MockTransport(lambda r: httpx.Response(200, json=ITEM))) as http:
        jellyfin = Jellyfin(config, http)
        jellyfin.ready = True
        with pytest.raises(Problem, match="audio"):
            await jellyfin.resolve(ID, 0, 200, -1)
        with pytest.raises(Problem, match="Seek"):
            await jellyfin.resolve(ID, 500, 1, -1)


def test_base_paths_and_external_sources(config):
    config.jellyfin_url = "https://internal.test/jellyfin"
    jf = Jellyfin(config, None)
    assert jf.media_url("/Videos/test") == "https://internal.test/jellyfin/Videos/test"
    assert jf.media_url("/jellyfin/Videos/test") == "https://internal.test/jellyfin/Videos/test"
    with pytest.raises(Problem):
        jf.media_url("https://attacker.test/media")
    with pytest.raises(Problem):
        jf.media_url("//attacker.test/media")


@pytest.mark.parametrize("admin,uid,message", [(True, "a" * 32, "non-admin"), (False, "b" * 32, "do not match")])
async def test_admin_tokens_and_mismatched_users_rejected(config, admin, uid, message):
    async with httpx.AsyncClient(transport=httpx.MockTransport(lambda r: httpx.Response(200, json={
            "Id": uid, "Policy": {"IsAdministrator": admin}}))) as http:
        jf = Jellyfin(config, http)
        jf.ready = True  # A previously accepted account may be changed by an administrator.
        with pytest.raises(Problem, match=message):
            await jf.check()
        assert not jf.ready
        with pytest.raises(Problem, match="not verified"):
            await jf.libraries()


async def test_catalog_and_playback_wait_for_account_verification(config):
    requests = []
    def upstream(request):
        requests.append(request.url.path)
        if request.url.path == "/Users/Me":
            return httpx.Response(200, json={"Id": config.jellyfin_user_id, "Policy": {"IsAdministrator": False}})
        return httpx.Response(200, json={"Items": []})
    async with httpx.AsyncClient(transport=httpx.MockTransport(upstream)) as http:
        jf = Jellyfin(config, http)
        with pytest.raises(Problem, match="not verified"):
            await jf.libraries()
        with pytest.raises(Problem, match="not verified"):
            await jf.resolve(ID, 0, None, -1)
        assert not requests
        await jf.check()
        assert await jf.libraries() == []
        assert len(requests) == 2


async def test_hdr_reported_only_by_playback_info_forces_transcode(config):
    config.jellyfin_force_transcode = False
    bodies = []
    def remote(request):
        if "PlaybackInfo" in request.url.path:
            bodies.append(json.loads(request.content))
            return httpx.Response(200, json={"PlaySessionId": "session", "MediaSources": [{"Id": "source",
                "SupportsDirectPlay": True, "TranscodingUrl": "/Videos/test/master.m3u8",
                "MediaStreams": [{"Type": "Video", "VideoRangeType": "HDR10"}]}]})
        return httpx.Response(200, json=ITEM)
    async with httpx.AsyncClient(transport=httpx.MockTransport(remote)) as http:
        jellyfin = Jellyfin(config, http)
        jellyfin.ready = True
        source = await jellyfin.resolve(ID, 0, None, -1)
    assert len(bodies) == 2 and bodies[-1]["EnableDirectPlay"] is False
    assert bodies[-1]["AllowVideoStreamCopy"] is False
    assert source.transcoded and "m3u8" in source.url


@pytest.mark.parametrize("metadata", [
    {"ImageTags": {"Thumb": "thumb"}},
    {"BackdropImageTags": ["backdrop"]},
    {"SeriesId": "c" * 32, "SeriesPrimaryImageTag": "poster"},
    {"ParentBackdropItemId": "c" * 32, "ParentBackdropImageTags": ["backdrop"]},
])
def test_metadata_exposes_artwork_for_jellyfin_fallbacks(metadata):
    assert public_item({**ITEM, **metadata})["artwork"] == f"/api/artwork/{ID}"


async def test_missing_primary_falls_back_to_authorized_series_poster(config):
    series_id = "c" * 32
    requests = []
    def remote(request):
        path = request.url.path
        requests.append(path)
        if "/Images/" in path:
            if f"/{ID}/" in path:
                return httpx.Response(404)
            return httpx.Response(200, content=b"poster", headers={"content-type": "image/webp"})
        if path.endswith(series_id):
            return httpx.Response(200, json={"Id": series_id, "Type": "Series"})
        return httpx.Response(200, json={**ITEM, "ImageTags": {"Primary": "stale"},
                                        "SeriesId": series_id, "SeriesPrimaryImageTag": "poster"})
    async with httpx.AsyncClient(transport=httpx.MockTransport(remote)) as http:
        jf = Jellyfin(config, http)
        jf.ready = True
        assert await jf.artwork(ID) == (b"poster", "image/webp")
    assert requests[-2:] == [f"/Users/{config.jellyfin_user_id}/Items/{series_id}",
                             f"/Items/{series_id}/Images/Primary"]


async def test_inaccessible_parent_artwork_is_not_fetched(config):
    series_id = "c" * 32
    def remote(request):
        assert "/Images/" not in request.url.path
        if request.url.path.endswith(series_id):
            return httpx.Response(404)
        return httpx.Response(200, json={**ITEM, "SeriesId": series_id,
                                        "SeriesPrimaryImageTag": "poster"})
    async with httpx.AsyncClient(transport=httpx.MockTransport(remote)) as http:
        jf = Jellyfin(config, http)
        jf.ready = True
        with pytest.raises(Problem, match="Artwork unavailable"):
            await jf.artwork(ID)


@pytest.mark.parametrize("audio,subtitle,expected", [(None, -1, 1), (3, -1, 3), (3, 2, 3), (1, -1, 1)])
async def test_transcoded_track_switch_overrides_stale_url_defaults(config, audio, subtitle, expected):
    item = {**ITEM, "MediaStreams": [*ITEM["MediaStreams"], {"Type": "Audio", "Index": 3}]}
    def remote(request):
        if "PlaybackInfo" in request.url.path:
            return httpx.Response(200, json={"PlaySessionId": "new-session", "MediaSources": [{
                "Id": "source", "DefaultAudioStreamIndex": 1, "MediaStreams": item["MediaStreams"],
                "SupportsDirectPlay": False, "TranscodingUrl": (
                    "/Videos/test/master.m3u8?AudioStreamIndex=1&audiostreamindex=1"
                    "&SubtitleStreamIndex=2&SubtitleMethod=External&PlaySessionId=old-session"
                    "&DeviceId=old-device&VideoCodec=hevc&videocodec=copy&api_key=private-key"
                    "&AllowVideoStreamCopy=true&enableautostreamcopy=true&MaxWidth=3840"
                    "&maxwidth=4096&MaxHeight=2160&MaxFramerate=60&VideoBitRate=40000000")}]})
        return httpx.Response(200, json=item)
    async with httpx.AsyncClient(transport=httpx.MockTransport(remote)) as http:
        jf = Jellyfin(config, http)
        jf.ready = True
        src = await jf.resolve(ID, 10, audio, subtitle)
    query = {key.lower(): value for key, value in parse_qs(urlsplit(src.url).query).items()}
    assert query["audiostreamindex"] == [str(expected)]
    assert query["subtitlestreamindex"] == [str(subtitle)]
    assert query["playsessionid"] == ["new-session"]
    assert query["deviceid"] == [jf.device_id]
    assert query["videocodec"] == ["h264"] and query["api_key"] == ["private-key"]
    copy_video = "false" if subtitle >= 0 else "true"
    assert query["allowvideostreamcopy"] == [copy_video]
    assert query["enableautostreamcopy"] == [copy_video]
    assert query["maxwidth"] == ["1920"] and query["maxheight"] == ["1080"]
    assert query["maxframerate"] == ["30"]
    assert query["videobitrate"] == [str(config.video_bitrate)]
    assert query.get("subtitlemethod") == (["Encode"] if subtitle >= 0 else None)
    assert src.audio_index == expected and src.worker()["audio_index"] is None
    assert src.seek == src.offset == 10


@pytest.mark.parametrize("selected,expected,ordinal", [(None, 2, 0), (2, 2, 0), (3, 3, 1), (4, 4, 2)])
async def test_direct_audio_uses_audio_order_not_global_jellyfin_index(config, selected, expected, ordinal):
    config.jellyfin_force_transcode = False
    streams = [{"Type": "Subtitle", "Index": 0}, {"Type": "Video", "Index": 1},
               {"Type": "Audio", "Index": 2, "IsDefault": True},
               {"Type": "Audio", "Index": 3}, {"Type": "Audio", "Index": 4}]
    def remote(request):
        if "PlaybackInfo" in request.url.path:
            return httpx.Response(200, json={"PlaySessionId": "session", "MediaSources": [{
                "Id": "source", "DefaultAudioStreamIndex": 2, "SupportsDirectPlay": True,
                "MediaStreams": streams}]})
        return httpx.Response(200, json={**ITEM, "MediaStreams": streams})
    async with httpx.AsyncClient(transport=httpx.MockTransport(remote)) as http:
        jf = Jellyfin(config, http)
        jf.ready = True
        src = await jf.resolve(ID, 10, selected, -1)
    assert src.audio_index == expected
    assert src.worker()["audio_ordinal"] == ordinal
    assert not src.transcoded


async def test_forced_transcode_does_not_fall_back_to_direct_without_transcode_url(config):
    config.jellyfin_force_transcode = True
    def remote(request):
        if "PlaybackInfo" in request.url.path:
            return httpx.Response(200, json={"PlaySessionId": "session", "MediaSources": [{
                "Id": "source", "SupportsDirectPlay": True}]})
        return httpx.Response(200, json=ITEM)
    async with httpx.AsyncClient(transport=httpx.MockTransport(remote)) as http:
        jf = Jellyfin(config, http)
        jf.ready = True
        with pytest.raises(Problem, match="Enable video transcoding") as error:
            await jf.resolve(ID, 0, None, -1)
    assert error.value.status == 422


@pytest.mark.parametrize("value,expected", [("true", True), ("false", False)])
def test_force_transcode_environment_setting(config, monkeypatch, value, expected):
    monkeypatch.setenv("JELLYFIN_FORCE_TRANSCODE", value)
    settings = type(config)(_env_file=None, **config.model_dump(exclude={"jellyfin_force_transcode"}))
    assert settings.jellyfin_force_transcode is expected


async def test_default_plays_compatible_source_without_requesting_transcode(config):
    assert config.jellyfin_force_transcode is False
    bodies = []
    def remote(request):
        if "PlaybackInfo" in request.url.path:
            bodies.append(json.loads(request.content))
            return httpx.Response(200, json={"PlaySessionId": "session", "MediaSources": [{
                "Id": "source", "SupportsDirectPlay": True}]})
        return httpx.Response(200, json=ITEM)
    async with httpx.AsyncClient(transport=httpx.MockTransport(remote)) as http:
        jf = Jellyfin(config, http)
        jf.ready = True
        source = await jf.resolve(ID, 10, None, -1)
    assert bodies[0]["EnableDirectPlay"] and bodies[0]["AllowVideoStreamCopy"]
    assert not source.transcoded and source.method == "DirectPlay"
    assert parse_qs(urlsplit(source.url).query)["Static"] == ["true"]
    assert source.seek == source.offset == 10


@pytest.mark.parametrize("force,hdr,subtitle", [(True, False, -1), (False, True, -1), (False, False, 2)])
async def test_required_video_conversion_disables_copy_even_when_direct_play_is_offered(config, force, hdr, subtitle):
    config.jellyfin_force_transcode = force
    item = {**ITEM, "MediaStreams": [*ITEM["MediaStreams"], {
        "Type": "Video", "VideoRange": "HDR" if hdr else "SDR"}]}
    def remote(request):
        if "PlaybackInfo" in request.url.path:
            return httpx.Response(200, json={"PlaySessionId": "session", "MediaSources": [{
                "Id": "source", "SupportsDirectPlay": True,
                "TranscodingUrl": "/Videos/test/master.m3u8?AllowVideoStreamCopy=true"}]})
        return httpx.Response(200, json=item)
    async with httpx.AsyncClient(transport=httpx.MockTransport(remote)) as http:
        jf = Jellyfin(config, http)
        jf.ready = True
        source = await jf.resolve(ID, 0, None, subtitle)
    query = parse_qs(urlsplit(source.url).query)
    assert source.transcoded and query["AllowVideoStreamCopy"] == ["false"]
    assert query["EnableAutoStreamCopy"] == ["false"]


@pytest.mark.parametrize("url", ["/Videos/test/master.m3u8?AllowVideoStreamCopy=false", None])
async def test_direct_stream_requires_prepared_url_and_allows_copy(config, url):
    def remote(request):
        if "PlaybackInfo" in request.url.path:
            return httpx.Response(200, json={"PlaySessionId": "session", "MediaSources": [{
                "Id": "source", "SupportsDirectPlay": False, "SupportsDirectStream": True,
                "TranscodingUrl": url}]})
        return httpx.Response(200, json=ITEM)
    async with httpx.AsyncClient(transport=httpx.MockTransport(remote)) as http:
        jf = Jellyfin(config, http)
        jf.ready = True
        if url is None:
            with pytest.raises(Problem, match="could not provide"):
                await jf.resolve(ID, 0, None, -1)
        else:
            source = await jf.resolve(ID, 10, None, -1)
            assert source.transcoded and source.seek == 10
            assert parse_qs(urlsplit(source.url).query)["AllowVideoStreamCopy"] == ["true"]


async def test_letter_filter_uses_display_titles_across_pages_and_keeps_filtered_order(config):
    genre = "c" * 32
    movies = [{"Id": f"{i:032x}", "Type": "Movie", "Name": f"The film {i}", "SortName": f"Film {i}"}
              for i in range(44)]
    filler = [{"Id": f"{i + 100:032x}", "Type": "Movie", "Name": "Different title"} for i in range(209)]
    ordered = [*movies[:41], *filler, *movies[41:]]
    scans = []

    def remote(request):
        params = request.url.params
        assert request.url.path == f"/Users/{config.jellyfin_user_id}/Items"
        assert params["GenreIds"] == genre
        assert params["SearchTerm"] == "film"
        assert params["SortBy"] == "ProductionYear,SortName"
        if "Ids" in params:
            assert params["Fields"] == "Overview,Genres"
            assert params["Ids"].split(",") == [movie["Id"] for movie in movies[40:]]
            return httpx.Response(200, json={"Items": list(reversed(movies[40:]))})
        assert params["EnableImages"] == "false"
        assert "Fields" not in params
        offset = int(params["StartIndex"])
        scans.append(offset)
        return httpx.Response(200, json={"Items": ordered[offset:offset + 250], "TotalRecordCount": len(ordered)})

    async with httpx.AsyncClient(transport=httpx.MockTransport(remote)) as http:
        jellyfin = Jellyfin(config, http)
        jellyfin.ready = True
        result = await jellyfin.browse("film", start=40, letter="T", genre=genre, sort="newest")

    assert scans == [0, 250]
    assert result["total"] == 44 and result["start"] == 40
    assert [item["title"] for item in result["items"]] == [movie["Name"] for movie in movies[40:]]


async def test_genres_use_the_dedicated_account_and_selected_library(config):
    def remote(request):
        if request.url.path.endswith(f"/Items/{ID}"):
            return httpx.Response(200, json={"Id": ID, "Type": "CollectionFolder"})
        assert request.url.path == "/Genres"
        assert request.url.params["UserId"] == config.jellyfin_user_id
        assert request.url.params["ParentId"] == ID
        assert request.url.params["IncludeItemTypes"] == "Movie,Series"
        return httpx.Response(200, json={"Items": [
            {"Id": "1", "Name": "Western", "Path": "/private"},
            {"Id": "2", "Name": "Animation"},
        ]})

    async with httpx.AsyncClient(transport=httpx.MockTransport(remote)) as http:
        jellyfin = Jellyfin(config, http)
        jellyfin.ready = True
        assert await jellyfin.genres(ID) == [
            {"id": "2", "title": "Animation"}, {"id": "1", "title": "Western"}
        ]


async def test_feature_backdrop_uses_landscape_image_without_changing_poster(config):
    artwork_item = {**ITEM, "ImageTags": {"Primary": "poster"}, "BackdropImageTags": ["landscape"]}
    images = []

    def remote(request):
        if "/Images/" not in request.url.path:
            return httpx.Response(200, json=artwork_item)
        images.append((request.url.path.rsplit("/", 1)[1], request.url.params["maxWidth"]))
        return httpx.Response(200, content=b"image", headers={"content-type": "image/webp"})

    async with httpx.AsyncClient(transport=httpx.MockTransport(remote)) as http:
        jellyfin = Jellyfin(config, http)
        jellyfin.ready = True
        metadata = await jellyfin.item(ID)
        assert metadata["artwork"] == f"/api/artwork/{ID}"
        assert metadata["backdrop"] == f"/api/artwork/{ID}?variant=backdrop"
        await jellyfin.artwork(ID)
        await jellyfin.artwork(ID, backdrop=True)

    assert images == [("Primary", "500"), ("Backdrop", "1200")]


async def test_featured_movies_use_random_library_sample_without_duplicate_or_incomplete_items(config):
    movie = {**ITEM, "Overview": "Description", "ImageTags": {"Primary": "poster"}}
    without_art = {**movie, "Id": "c" * 32, "ImageTags": {}}
    without_overview = {**movie, "Id": "d" * 32, "Overview": " "}
    tv = {**movie, "Id": "e" * 32, "Type": "Series"}
    more = [{**movie, "Id": f"{n:032x}"} for n in range(10)]

    def remote(request):
        assert request.url.path == f"/Users/{config.jellyfin_user_id}/Items"
        assert request.url.params["SortBy"] == "Random"
        assert request.url.params["IncludeItemTypes"] == "Movie"
        assert request.url.params["HasOverview"] == "true"
        return httpx.Response(200, json={"Items": [movie, movie, without_art, without_overview, tv, *more]})

    async with httpx.AsyncClient(transport=httpx.MockTransport(remote)) as http:
        jellyfin = Jellyfin(config, http)
        jellyfin.ready = True
        result = await jellyfin.featured_movies()
    assert [item["id"] for item in result] == [ID, *(item["Id"] for item in more[:5])]


async def test_season_episode_lookup_keeps_the_complete_jellyfin_order(config):
    episodes = [
        {"Id": f"{i:032x}", "Type": "Episode", "IndexNumber": i, "Name": f"Episode {i}"}
        for i in range(1, 122)
    ]
    offsets = []

    def remote(request):
        if request.url.path.endswith(f"/Items/{ID}"):
            return httpx.Response(200, json={"Id": ID, "Type": "Season"})
        params = request.url.params
        assert params["ParentId"] == ID
        assert params["IncludeItemTypes"] == "Episode"
        assert params["SortBy"] == "IndexNumber,SortName"
        assert params["IsMissing"] == "false"
        offset = int(params["StartIndex"])
        offsets.append(offset)
        return httpx.Response(200, json={"TotalRecordCount": len(episodes),
                                        "Items": episodes[offset:offset + int(params["Limit"])]})

    async with httpx.AsyncClient(transport=httpx.MockTransport(remote)) as http:
        jellyfin = Jellyfin(config, http)
        jellyfin.ready = True
        result = await jellyfin.season_episodes(ID, 250)
        assert offsets == [0, 100]
        assert [item["episode"] for item in result] == list(range(1, 122))
        with pytest.raises(Problem, match="will not fit"):
            await jellyfin.season_episodes(ID, 120)

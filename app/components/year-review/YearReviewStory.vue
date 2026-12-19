<template>
  <article class="yr-story" :class="`yr-story-${chapter}`">
    <template v-if="chapter === 'intro'">
      <div class="yr-cover-year" aria-hidden="true">{{ data.year }}</div>
      <div class="yr-intro-copy">
        <p class="yr-eyebrow">{{ locale.edition(data.year) }}</p>
        <h1 class="yr-title yr-title-cover">{{ locale.storyIntro }}</h1>
        <div class="yr-cover-stats">
          <p>
            <strong>{{ number(data.totalRequests) }}</strong><span>{{ locale.requests }}</span>
          </p>
          <p>
            <strong>{{ number(data.totalVotes) }}</strong><span>{{ locale.votesCast }}</span>
          </p>
          <p>
            <strong>{{ number(data.playedRequests) }}</strong><span>{{ locale.markedPlayed }}</span>
          </p>
        </div>
        <span v-if="data.totalRequests" class="yr-played-rate"
          >{{ data.playedRate }}% · {{ locale.markedPlayed }}</span
        >
      </div>
      <div class="yr-record-art" aria-hidden="true">
        <div class="yr-record">
          <div class="yr-record-label"><span class="yr-record-hole" /></div>
        </div>
        <span class="yr-record-caption">{{ locale.musicJourney }}</span>
      </div>
    </template>

    <template v-else-if="chapter === 'first'">
      <div class="yr-song-art">
        <span class="yr-sticker">{{ locale.firstSongBadge }}</span>
        <div class="yr-cover-frame">
          <PlayerCover
            class="yr-decoded-cover"
            :src="getCoverLargeUrl(data.firstSong.cover)"
            :fallback-src="convertToHttps(data.firstSong.cover)"
            :alt="data.firstSong.title"
            retry-once
          >
            <div class="yr-empty-cover"><Icon name="music" :size="76" /></div>
          </PlayerCover>
        </div>
        <span class="yr-art-caption">01 / {{ data.year }}</span>
      </div>
      <div class="yr-song-copy">
        <p class="yr-eyebrow">{{ locale.chapters.first }}</p>
        <h2 class="yr-title yr-date-title">
          {{ data.firstSong.requestedDate || data.firstSong.requestedAt.split(' ')[0] }}
        </h2>
        <time class="yr-date">{{ data.firstSong.requestedAt }}</time>
        <h3 class="yr-song-title">{{ data.firstSong.title }}</h3>
        <p class="yr-artist">{{ data.firstSong.artist }}</p>
        <div v-if="data.lastSong" class="yr-latest-song">
          <span>{{ locale.lastSongLabel }}</span><time>{{ data.lastSong.requestedAt }}</time>
          <strong>{{ data.lastSong.title }}</strong><small>{{ data.lastSong.artist }}</small>
        </div>
        <div v-if="data.semesterDistribution?.length" class="yr-semesters">
          <span v-for="semester in data.semesterDistribution" :key="semester.name"
            >{{ semester.name }}<b>{{ semester.count }}</b></span
          >
        </div>
      </div>
    </template>

    <template v-else-if="chapter === 'rhythm'">
      <div class="yr-section-heading">
        <p class="yr-eyebrow">{{ locale.chapters.rhythm }}</p>
        <h2 class="yr-title yr-month-title">
          {{ data.activeMonth ? locale.activeMonth(data.activeMonth) : locale.rhythmTitle }}
        </h2>
        <p v-if="data.activeMonth" class="yr-heading-caption">{{ locale.mostActive }}</p>
      </div>
      <div class="yr-rhythm-summary">
        <p>
          <strong>{{ data.activeDays }}</strong><span>{{ locale.activeDays }}</span>
        </p>
        <p>
          <strong>{{ data.longestStreak }}</strong><span>{{ locale.longestStreak }}</span>
        </p>
        <p v-if="data.topPeriod">
          <strong class="yr-period-name">{{ locale.periods[data.topPeriod] }}</strong><span>{{
            locale.favoritePeriod
          }}</span>
        </p>
      </div>
      <div class="yr-chart-legend">
        <span>{{ locale.requests }}</span><span>{{ locale.votesCast }}</span>
      </div>
      <div class="yr-months" role="group" :aria-label="locale.monthlyTimeline">
        <button
          v-for="month in data.months"
          :key="month.month"
          type="button"
          :class="{ selected: month.month === selectedMonth }"
          :aria-label="locale.monthDetail(month.month, month.requests, month.votes)"
          :aria-pressed="month.month === selectedMonth"
          @click="selectedMonth = month.month"
        >
          <span class="yr-month-columns" aria-hidden="true"
            ><i :style="{ height: `${barHeight(month.requests)}%` }" /><i
              :style="{ height: `${barHeight(month.votes)}%` }"
          /></span>
          <span>{{ month.month.toString().padStart(2, '0') }}</span>
        </button>
      </div>
      <p class="yr-chart-detail" aria-live="polite">
        {{
          locale.monthDetail(
            selectedMonthData.month,
            selectedMonthData.requests,
            selectedMonthData.votes
          )
        }}
      </p>
      <div class="yr-periods">
        <span v-for="period in data.periods" :key="period.key"
          ><b>{{ locale.periods[period.key] }}</b
          ><small>{{ period.startHour }}:00–{{ period.endHour }}:00</small
          ><strong>{{ period.count }}</strong></span
        >
      </div>
    </template>

    <template v-else-if="chapter === 'popular'">
      <div class="yr-section-heading">
        <p class="yr-eyebrow">{{ locale.chapters.popular }}</p>
        <h2 class="yr-title yr-popular-title">{{ data.popularSongs[0].title }}</h2>
        <p class="yr-heading-caption">{{ locale.receivedSummary(data.receivedVotes) }}</p>
      </div>
      <div class="yr-popular-feature">
        <div class="yr-popular-cover yr-cover-frame">
          <PlayerCover
            class="yr-decoded-cover"
            :src="getCoverLargeUrl(data.popularSongs[0].cover)"
            :fallback-src="convertToHttps(data.popularSongs[0].cover)"
            :alt="data.popularSongs[0].title"
            retry-once
          >
            <div class="yr-empty-cover"><Icon name="music" :size="64" /></div>
          </PlayerCover>
          <span>#01</span>
        </div>
        <div>
          <p class="yr-artist yr-popular-artist">{{ data.popularSongs[0].artist }}</p>
          <p class="yr-vote-total">
            <strong>{{ data.popularSongs[0].voteCount }}</strong>{{ locale.receivedVotesLabel }}
          </p>
        </div>
      </div>
      <ol class="yr-track-list">
        <li v-for="(song, index) in data.popularSongs.slice(1)" :key="song.id">
          <span>{{ String(index + 2).padStart(2, '0') }}</span>
          <div>
            <strong>{{ song.title }}</strong><small>{{ song.artist }}</small>
          </div>
          <b>{{ song.voteCount }}</b>
        </li>
      </ol>
    </template>

    <template v-else-if="chapter === 'taste'">
      <div class="yr-section-heading">
        <p class="yr-eyebrow">{{ locale.chapters.taste }}</p>
        <h2 class="yr-title">{{ locale.tasteTitle }}</h2>
        <span class="yr-heading-caption">{{ locale.artistCount(data.artistCount) }}</span>
      </div>
      <ol class="yr-artist-list">
        <li v-for="(artist, index) in data.topArtists" :key="artist.name">
          <span>{{ String(index + 1).padStart(2, '0') }}</span>
          <h3>{{ artist.name }}</h3>
          <b>{{ locale.requestTimes(artist.count) }}</b>
        </li>
      </ol>
      <div class="yr-platforms">
        <h3>{{ locale.platformMix }}</h3>
        <div v-for="platform in data.platformDistribution" :key="platform.platform">
          <span>{{ platformName(platform.platform) }}</span>
          <div class="yr-platform-track"><i :style="{ width: `${platform.percentage}%` }" /></div>
          <b>{{ platform.percentage }}%</b>
        </div>
      </div>
    </template>

    <template v-else-if="chapter === 'community'">
      <div class="yr-section-heading">
        <p class="yr-eyebrow">{{ locale.chapters.community }}</p>
        <h2 class="yr-title">{{ locale.communityTitle }}</h2>
      </div>
      <div class="yr-community-layout">
        <div v-if="data.collaborationCount" class="yr-community-card">
          <strong>{{ data.collaborationCount }}</strong>
          <h3>{{ locale.collaborations }}</h3>
        </div>
        <div v-if="data.replayRequestCount" class="yr-community-card yr-community-replay">
          <strong>{{ data.replayRequestCount }}</strong>
          <h3>{{ locale.replayRequests }}</h3>
          <p>{{ locale.fulfilledReplays(data.fulfilledReplayCount) }}</p>
        </div>
      </div>
    </template>

    <template v-else-if="chapter === 'duration'">
      <div class="yr-section-heading">
        <p class="yr-eyebrow">{{ locale.chapters.duration }}</p>
        <h2 class="yr-title">{{ locale.durationTitle }}</h2>
      </div>
      <div class="yr-duration">
        <strong>{{ number(Math.round(data.totalDurationSeconds / 60)) }}</strong><span>{{
          locale.minutesUnit
        }}</span>
      </div>
      <p class="yr-duration-coverage">
        {{ locale.durationSummary(data.knownDurationCount, data.totalRequests) }}
      </p>
      <div class="yr-duration-tape" aria-hidden="true"><span /><i /><i /><span /></div>
    </template>

    <template v-else-if="chapter === 'outro'">
      <div class="yr-outro-copy">
        <p class="yr-eyebrow">{{ locale.chapters.outro }}</p>
        <h2 class="yr-title">{{ locale.outroTitle }}</h2>
        <button type="button" class="yr-button" :disabled="exporting" @click="emit('share')">
          <AppSpinner v-if="exporting" :size="17" color="white" /><Icon
            v-else
            name="download"
            :size="18"
          />{{ exporting ? locale.exporting : locale.saveCard }}
        </button>
        <p v-if="exportError" role="alert" class="yr-export-error">{{ exportError }}</p>
      </div>
      <ShareCard ref="shareCardRef" :data="data" />
    </template>
  </article>
</template>

<script setup>
import { computed, ref } from 'vue'
import Icon from '~/components/UI/Icon.vue'
import AppSpinner from '~/components/UI/Common/AppSpinner.vue'
import ShareCard from '~/components/year-review/ShareCard.vue'
import PlayerCover from '~/components/UI/AudioPlayer/PlayerCover.vue'
import { useLocale } from '~/utils/locale'
import { convertToHttps, getCoverLargeUrl } from '~/utils/url'
const props = defineProps({
  data: { type: Object, required: true },
  chapter: { type: String, required: true },
  exporting: Boolean,
  exportError: { type: String, default: '' }
})
const emit = defineEmits(['share'])
const { yearReview: locale, currentLocale } = useLocale()
const selectedMonth = ref(props.data.activeMonth || 1)
const selectedMonthData = computed(
  () =>
    props.data.months?.find((month) => month.month === selectedMonth.value) || {
      month: 1,
      requests: 0,
      votes: 0
    }
)
const maximum = computed(() =>
  Math.max(1, ...(props.data.months || []).flatMap((month) => [month.requests, month.votes]))
)
const barHeight = (value) => (value ? Math.max(4, (value / maximum.value) * 100) : 0)
const number = (value) => Number(value || 0).toLocaleString(currentLocale.value)
const platformName = (platform) => locale.value.platforms[platform] || locale.value.otherPlatform
const shareCardRef = ref(null)
defineExpose({ getShareElement: () => shareCardRef.value?.shareCardRef })
</script>

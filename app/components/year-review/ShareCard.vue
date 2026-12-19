<template>
  <div ref="shareCardRef" class="yr-share-card">
    <header>
      <span>{{ siteTitle }}</span><span>{{ locale.hintLabel }}</span>
    </header>
    <div class="yr-share-year">{{ data.year }}</div>
    <h3>{{ locale.shareTitle }}</h3>
    <div class="yr-share-motif" aria-hidden="true">
      <i v-for="i in 32" :key="i" :style="{ width: `${1 + ((i * 7) % 4)}px` }" />
    </div>
    <div class="yr-share-stats">
      <p>
        <strong>{{ data.totalRequests }}</strong><span>{{ locale.requests }}</span>
      </p>
      <p>
        <strong>{{ data.activeDays }}</strong><span>{{ locale.activeDays }}</span>
      </p>
      <p>
        <strong>{{ data.receivedVotes }}</strong><span>{{ locale.receivedVotesLabel }}</span>
      </p>
    </div>
    <div v-if="data.topArtist" class="yr-share-artist">
      <span>{{ locale.favoriteArtist }}</span><strong>{{ data.topArtist }}</strong>
    </div>
    <div v-if="data.popularSongs?.length" class="yr-share-song">
      <span>{{ locale.popularSong }}</span><strong>{{ data.popularSongs[0].title }}</strong>
    </div>
    <footer>
      <span>{{ siteTitle }}</span><span>{{ locale.asOf(data.asOf) }}</span>
    </footer>
  </div>
</template>

<script setup>
import { ref } from 'vue'
import { useLocale } from '~/utils/locale'
import { useSiteConfig } from '~/composables/useSiteConfig'
defineProps({ data: { type: Object, required: true } })
const shareCardRef = ref(null)
const { yearReview: locale } = useLocale()
const { siteTitle } = useSiteConfig()
defineExpose({ shareCardRef })
</script>

<style scoped>
.yr-share-card {
  width: 340px;
  min-height: 500px;
  flex: 0 0 auto;
  padding: 28px;
  background: var(--bg-secondary);
  color: var(--text-primary);
  border: 1px solid var(--border-secondary);
  border-radius: 0;
  transform: rotate(2deg);
  overflow: hidden;
}
header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0.04em;
  gap: 16px;
}
header span:first-child {
  min-width: 0;
  flex: 1;
  overflow-wrap: anywhere;
  line-height: 1.5;
}
header span:last-child {
  flex-shrink: 0;
}
.yr-share-year {
  font-size: 102px;
  font-weight: 900;
  line-height: 1.2;
  letter-spacing: -0.07em;
  color: var(--primary);
}
h3 {
  font-size: 22px;
  font-weight: 800;
  white-space: pre-line;
  margin: 4px 0 22px;
  line-height: 1.3;
}
.yr-share-motif {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 60px;
  margin-bottom: 18px;
}
.yr-share-motif i {
  display: block;
  height: 40px;
  flex-shrink: 0;
  background: var(--primary);
}
.yr-share-motif i:nth-child(even) {
  height: 32px;
}
.yr-share-stats {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  padding: 18px 0;
  border-top: 1px dashed var(--border-secondary);
  border-bottom: 1px dashed var(--border-secondary);
  gap: 12px;
}
p {
  margin: 0;
}
.yr-share-stats strong {
  display: block;
  font-size: 28px;
  line-height: 1.4;
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}
.yr-share-stats span,
.yr-share-artist span,
.yr-share-song span {
  display: block;
  font-size: 10px;
  color: var(--text-secondary);
  line-height: 1.5;
}
.yr-share-artist,
.yr-share-song {
  margin-top: 16px;
}
.yr-share-artist strong,
.yr-share-song strong {
  display: block;
  font-size: 16px;
  margin-top: 4px;
  line-height: 1.4;
  overflow-wrap: anywhere;
}
footer {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 24px;
  font-size: 9px;
  color: var(--text-tertiary);
}
</style>

<script lang="ts">
	import { ripple } from '#lib/ripple';
	import { Accessibility, Baby, ChevronLeft, UserRound } from '@lucide/svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	let edits = $state<{ lansia?: boolean; disabilitas?: boolean; bayi?: boolean; consent?: boolean }>({});
	const lansia = $derived(edits.lansia ?? Boolean(data.user?.vulnerability?.lansia));
	const disabilitas = $derived(edits.disabilitas ?? Boolean(data.user?.vulnerability?.disabilitas));
	const bayi = $derived(edits.bayi ?? Boolean(data.user?.vulnerability?.bayi));
	const consent = $derived(edits.consent ?? Boolean(data.user?.vulnerability?.consent));
	const needsConsent = $derived(lansia || disabilitas || bayi);
	const canSave = $derived(!needsConsent || consent);
</script>

<svelte:head><title>Tandai kerentanan · Friendly Neighborhood</title></svelte:head>

<main class="pad sheet stack" style="padding-top: 12px;">
	<a class="back" href="/wilayah"><ChevronLeft size={20} /> Tandai kerentanan</a>
	<p class="lead">Langkah ini opsional. Data membantu ketua RT dan relawan memprioritaskan pengecekan jika Anda belum merespons.</p>
	{#if form?.message}<p class="error">{form.message}</p>{/if}
	<form class="stack" method="POST">
		<label class="choice" class:selected={lansia}>
			<span class="mark"><UserRound size={18} /></span>
			<span class="copy"><strong>Lansia</strong><p>Saya termasuk kelompok lanjut usia.</p></span>
			<input type="checkbox" name="lansia" value="ya" checked={lansia} onchange={(e) => (edits.lansia = e.currentTarget.checked)} />
			<span class="radio"></span>
		</label>
		<label class="choice" class:selected={disabilitas}>
			<span class="mark"><Accessibility size={18} /></span>
			<span class="copy"><strong>Disabilitas</strong><p>Saya atau anggota rumah yang terdaftar memiliki disabilitas.</p></span>
			<input type="checkbox" name="disabilitas" value="ya" checked={disabilitas} onchange={(e) => (edits.disabilitas = e.currentTarget.checked)} />
			<span class="radio"></span>
		</label>
		<label class="choice" class:selected={bayi}>
			<span class="mark"><Baby size={18} /></span>
			<span class="copy"><strong>Punya bayi atau balita</strong><p>Di rumah ada bayi atau anak balita.</p></span>
			<input type="checkbox" name="bayi" value="ya" checked={bayi} onchange={(e) => (edits.bayi = e.currentTarget.checked)} />
			<span class="radio"></span>
		</label>
		<label class="choice" class:selected={consent}>
			<span class="copy"><strong>Saya setuju data kerentanan ini hanya dilihat Ketua RT dan relawan di kelurahan saya.</strong></span>
			<input type="checkbox" name="consent" value="ya" checked={consent} onchange={(e) => (edits.consent = e.currentTarget.checked)} />
			<span class="radio"></span>
		</label>
		<button class="btn primary" use:ripple disabled={!canSave}>Simpan dan lanjut</button>
		<p class="muted">Tombol aktif setelah persetujuan dicentang bila ada kerentanan. Data bisa dihapus kapan saja di Profil.</p>
	</form>
	<form method="POST">
		<input type="hidden" name="lewati" value="ya" />
		<button class="btn ghost" type="submit">Lewati dulu</button>
	</form>
</main>

<style>
	label.choice input { position: absolute; opacity: 0; pointer-events: none; }
	label.choice { position: relative; }
</style>

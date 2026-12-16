/**
 * Curated iconic TMDB movie catalog used to enrich the semantic vector index
 * alongside live TMDB popular, top-rated, and trending movies.
 * All IDs, poster paths, and genre IDs correspond to real TMDB records.
 */
const CURATED_MOVIES = [
    {
        id: 10681,
        title: 'WALL-E',
        overview: 'In the distant future, a small waste-collecting robot inadvertently embarks on a space journey that will ultimately decide the fate of mankind after falling in love with another robot.',
        genre_ids: [16, 10751, 878],
        release_date: '2008-06-22',
        vote_average: 8.1,
        popularity: 85.0,
        poster_path: '/hbhFnRzzg6ZDmm8YAmxBnQpQIPh.jpg',
        keywords: ['lonely robot', 'ruined earth', 'environmental', 'love', 'space', 'ai', 'silent', 'emotional']
    },
    {
        id: 27205,
        title: 'Inception',
        overview: 'A thief who steals corporate secrets through the use of dream-sharing technology is given the inverse task of planting an idea into the mind of a CEO.',
        genre_ids: [28, 878, 12],
        release_date: '2010-07-15',
        vote_average: 8.4,
        popularity: 120.0,
        poster_path: '/oYuLEt3zVCKq57qu2F8dT7NIa6f.jpg',
        keywords: ['dream', 'subconscious', 'heist', 'mind-bending', 'corporate espionage', 'reality', 'twist']
    },
    {
        id: 157336,
        title: 'Interstellar',
        overview: 'The adventures of a group of explorers who make use of a newly discovered wormhole to surpass the limitations on human space travel and conquer the vast distances involved in an interstellar voyage.',
        genre_ids: [12, 18, 878],
        release_date: '2014-11-05',
        vote_average: 8.4,
        popularity: 150.0,
        poster_path: '/gEU2QniE6E77NI6lCU6MxlNBvIx.jpg',
        keywords: ['space', 'time dilation', 'father daughter', 'emotional', 'black hole', 'survival', 'relativity']
    },
    {
        id: 329865,
        title: 'Arrival',
        overview: 'Taking place after alien crafts land around the world, an expert linguist is recruited by the military to determine whether they come in peace or are a threat.',
        genre_ids: [18, 878, 9648],
        release_date: '2016-11-10',
        vote_average: 7.6,
        popularity: 72.0,
        poster_path: '/x2FJsf1ElAgr63Y3PNPtJrcmpoe.jpg',
        keywords: ['alien', 'first contact', 'linguistics', 'time', 'grief', 'emotional', 'memory', 'philosophical']
    },
    {
        id: 38,
        title: 'Eternal Sunshine of the Spotless Mind',
        overview: 'When their relationship turns sour, a couple undergoes a medical procedure to have each other erased from their memories forever.',
        genre_ids: [878, 18, 10749],
        release_date: '2004-03-19',
        vote_average: 8.1,
        popularity: 68.0,
        poster_path: '/5MwkWH9tYHv3mV9OdYTMR5qreIz.jpg',
        keywords: ['memory erasure', 'breakup', 'heartbreak', 'surreal', 'emotional', 'love', 'mind-bending']
    },
    {
        id: 354912,
        title: 'Coco',
        overview: 'Despite his family\'s baffling generations-old ban on music, Miguel dreams of becoming an accomplished musician and enters the Land of the Dead to find his great-great-grandfather.',
        genre_ids: [10751, 16, 10402, 12],
        release_date: '2017-10-27',
        vote_average: 8.2,
        popularity: 95.0,
        poster_path: '/gGEsBPAijhVUFoiNpgZXqRVWJt2.jpg',
        keywords: ['afterlife', 'music', 'family', 'ancestors', 'emotional', 'tearjerker', 'mexico', 'memory']
    },
    {
        id: 335984,
        title: 'Blade Runner 2049',
        overview: 'Young Blade Runner K\'s discovery of a long-buried secret leads him to track down former Blade Runner Rick Deckard, who\'s been missing for thirty years.',
        genre_ids: [878, 18],
        release_date: '2017-10-04',
        vote_average: 7.6,
        popularity: 88.0,
        poster_path: '/gajva2L0rPYkEWjzgFlBXCAVBE5.jpg',
        keywords: ['cyberpunk', 'replicant', 'android', 'dystopia', 'detective', 'neon', 'identity', 'ai']
    },
    {
        id: 152601,
        title: 'Her',
        overview: 'In the not so distant future, Theodore, a lonely writer, purchases a newly developed operating system designed to meet the user\'s every need and falls in love with it.',
        genre_ids: [10749, 878, 18],
        release_date: '2013-12-18',
        vote_average: 7.9,
        popularity: 60.0,
        poster_path: '/eCOtqtfvn7mxGl6nfmq4b1exJRc.jpg',
        keywords: ['loneliness', 'artificial intelligence', 'romance', 'future', 'emotional', 'digital love']
    },
    {
        id: 286217,
        title: 'The Martian',
        overview: 'During a manned mission to Mars, Astronaut Mark Watney is presumed dead after a fierce storm and left behind by his crew, fighting to survive on the hostile planet.',
        genre_ids: [18, 12, 878],
        release_date: '2015-09-30',
        vote_average: 7.7,
        popularity: 79.0,
        poster_path: '/5BHuvQ6p9kfc091Z8RiFNhCwL4b.jpg',
        keywords: ['mars', 'astronaut', 'survival', 'science', 'space', 'rescue', 'optimistic']
    },
    {
        id: 122906,
        title: 'About Time',
        overview: 'At the age of 21, Tim discovers he can travel in time and change what happens in his own life, using his gift to find love and cherish everyday moments with his father.',
        genre_ids: [18, 10749, 14],
        release_date: '2013-09-04',
        vote_average: 7.9,
        popularity: 64.0,
        poster_path: '/ls6z3k8M8x8bF6F1Q7xP1Y3f7wT.jpg',
        keywords: ['time travel', 'family', 'father', 'romance', 'emotional', 'heartfelt', 'bittersweet']
    },
    {
        id: 496243,
        title: 'Parasite',
        overview: 'All unemployed, Ki-taek\'s family takes peculiar interest in the wealthy and glamorous Parks for their livelihood until they get entangled in an unexpected incident.',
        genre_ids: [35, 53, 18],
        release_date: '2019-05-30',
        vote_average: 8.5,
        popularity: 110.0,
        poster_path: '/7IiTTgloJzvGI1TAYymCfbfl3vT.jpg',
        keywords: ['class divide', 'social satire', 'dark comedy', 'thriller', 'twist', 'korean', 'family']
    },
    {
        id: 129,
        title: 'Spirited Away',
        overview: 'A young girl, Chihiro, becomes trapped in a strange new world of spirits when her parents undergo a mysterious transformation and must find the courage to free them.',
        genre_ids: [16, 10751, 14],
        release_date: '2001-07-20',
        vote_average: 8.5,
        popularity: 92.0,
        poster_path: '/39wmItIWsg5sZMyRUHLkWBcuVCM.jpg',
        keywords: ['anime', 'spirits', 'magical world', 'coming of age', 'ghibli', 'fantasy', 'courage']
    },
    {
        id: 244786,
        title: 'Whiplash',
        overview: 'Under the direction of a ruthless instructor, a talented young drummer begins to pursue perfection at any cost, even his humanity.',
        genre_ids: [18, 10402],
        release_date: '2014-10-10',
        vote_average: 8.4,
        popularity: 77.0,
        poster_path: '/7fn624j5lj3xTme2SgiLCeuedmO.jpg',
        keywords: ['jazz', 'drummer', 'obsession', 'mentor', 'ambition', 'intense', 'music']
    },
    {
        id: 546554,
        title: 'Knives Out',
        overview: 'When renowned crime novelist Harlan Thrombey is found dead at his estate just after his 85th birthday, the inquisitive Detective Benoit Blanc is mysteriously enlisted to investigate.',
        genre_ids: [35, 80, 9648],
        release_date: '2019-11-27',
        vote_average: 7.8,
        popularity: 84.0,
        poster_path: '/pThyQovXQrw2m0s9x82twj48Jq4.jpg',
        keywords: ['whodunit', 'murder mystery', 'detective', 'twist', 'mansion', 'family secrets']
    },
    {
        id: 278,
        title: 'The Shawshank Redemption',
        overview: 'Imprisoned in the 1940s for the double murder of his wife and her lover, upstanding banker Andy Dufresne begins a new life at Shawshank prison, forming a lifelong friendship.',
        genre_ids: [18, 80],
        release_date: '1994-09-23',
        vote_average: 8.7,
        popularity: 135.0,
        poster_path: '/9cqNxx0GxF0bflZmeSMuL5tnGzr.jpg',
        keywords: ['prison', 'hope', 'friendship', 'escape', 'redemption', 'inspiring', 'classic']
    },
    {
        id: 603,
        title: 'The Matrix',
        overview: 'Set in the 22nd century, The Matrix tells the story of a computer hacker who joins a group of underground insurgents fighting the vast and powerful computers who now rule the earth.',
        genre_ids: [28, 878],
        release_date: '1999-03-31',
        vote_average: 8.2,
        popularity: 105.0,
        poster_path: '/f89U3ADr1oiB1s9GkdPOEpXUk5H.jpg',
        keywords: ['simulation', 'virtual reality', 'hacker', 'cyberpunk', 'rebellion', 'martial arts']
    },
    {
        id: 120467,
        title: 'The Grand Budapest Hotel',
        overview: 'The adventures of Gustave H, a legendary concierge at a famous hotel, and Zero Moustafa, the lobby boy who becomes his most trusted friend amidst a stolen painting and family fortune.',
        genre_ids: [35, 18],
        release_date: '2014-02-26',
        vote_average: 8.0,
        popularity: 66.0,
        poster_path: '/eWdyYQreja6JGCzqHWXpWHDrrPo.jpg',
        keywords: ['quirky', 'whimsical', 'hotel', 'heist', 'friendship', 'wes anderson', 'comedy']
    },
    {
        id: 1124,
        title: 'The Prestige',
        overview: 'A mysterious story of two magicians whose intense rivalry leads them on a life-long battle for supremacy full of obsession, deceit and jealousy with dangerous and deadly consequences.',
        genre_ids: [18, 9648, 878],
        release_date: '2006-10-17',
        vote_average: 8.2,
        popularity: 76.0,
        poster_path: '/bdN3gXuIZYaJP7ftKK2sU0nPtEA.jpg',
        keywords: ['magicians', 'rivalry', 'illusion', 'twist', 'obsession', 'mystery', 'victorian']
    },
    {
        id: 76341,
        title: 'Mad Max: Fury Road',
        overview: 'An apocalyptic story set in the furthest reaches of our planet, in a stark desert landscape where humanity is broken and rebels fight to survive across the wasteland.',
        genre_ids: [28, 12, 878],
        release_date: '2015-05-13',
        vote_average: 7.6,
        popularity: 90.0,
        poster_path: '/hA2ple9q4qnwxp3hKVNhroipsir.jpg',
        keywords: ['post-apocalyptic', 'desert', 'chase', 'survival', 'high octane', 'rebellion']
    },
    {
        id: 372058,
        title: 'Your Name.',
        overview: 'High schoolers Mitsuha and Taki are complete strangers living separate lives until they suddenly switch places, embarking on a search across time and distance to meet.',
        genre_ids: [16, 10749, 18],
        release_date: '2016-08-26',
        vote_average: 8.5,
        popularity: 82.0,
        poster_path: '/q719jXXEzOoYaps6babgKnONONX.jpg',
        keywords: ['body swap', 'time travel', 'anime', 'romance', 'fate', 'emotional', 'comet']
    },
    {
        id: 508442,
        title: 'Soul',
        overview: 'Joe Gardner is a middle school band teacher whose life hasn\'t quite gone the way he expected. His true passion is jazz until an accident separates his soul from his body.',
        genre_ids: [16, 10751, 35, 14],
        release_date: '2020-12-25',
        vote_average: 8.1,
        popularity: 74.0,
        poster_path: '/hm58Jw4Lw8OIeECIq5qyPYhAeRJ.jpg',
        keywords: ['jazz', 'afterlife', 'purpose', 'meaning of life', 'animated', 'philosophical', 'emotional']
    },
    {
        id: 68718,
        title: 'Django Unchained',
        overview: 'With the help of a German bounty hunter, a freed slave sets out to rescue his wife from a brutal Mississippi plantation owner.',
        genre_ids: [18, 37],
        release_date: '2012-12-25',
        vote_average: 8.2,
        popularity: 89.0,
        poster_path: '/7oWY8VDWW7thTzWh3OKYRkWUlD5.jpg',
        keywords: ['western', 'revenge', 'rescue', 'bounty hunter', 'justice', 'tarantino']
    },
    {
        id: 419430,
        title: 'Get Out',
        overview: 'Chris and his girlfriend Rose go upstate to visit her parents for the weekend, where an unsettling series of discoveries leads him to a terrifying truth.',
        genre_ids: [9648, 53, 27],
        release_date: '2017-02-24',
        vote_average: 7.6,
        popularity: 75.0,
        poster_path: '/tFXcEccSQMf3lfhfXKSU9iRBpa3.jpg',
        keywords: ['psychological horror', 'social thriller', 'hypnosis', 'paranoia', 'twist', 'suspense']
    },
    {
        id: 14160,
        title: 'Up',
        overview: 'Carl Fredricksen spent his entire life dreaming of exploring the globe and experiencing life to its fullest, tying thousands of balloons to his house to fly to South America.',
        genre_ids: [16, 35, 10751, 12],
        release_date: '2009-05-28',
        vote_average: 8.0,
        popularity: 86.0,
        poster_path: '/vpbaStTMt8qqXaEgnOR2EE4DNJk.jpg',
        keywords: ['grief', 'adventure', 'balloons', 'elderly', 'friendship', 'heartwarming', 'tearjerker']
    },
    {
        id: 155,
        title: 'The Dark Knight',
        overview: 'Batman raises the stakes in his war on crime and faces the Joker, a criminal mastermind thrusting Gotham into anarchy.',
        genre_ids: [18, 28, 80, 53],
        release_date: '2008-07-16',
        vote_average: 8.5,
        popularity: 140.0,
        poster_path: '/qJ2tW6WMUDux911r6m7haRef0WH.jpg',
        keywords: ['superhero', 'chaos', 'vigilante', 'crime', 'moral dilemma', 'dark thriller']
    }
];

module.exports = { CURATED_MOVIES };
